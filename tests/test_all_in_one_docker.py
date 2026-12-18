"""Contract tests for the all-in-one Docker image and entrypoint."""

from __future__ import annotations

import contextlib
import os
import shlex
import shutil
import signal
import stat
import subprocess
import time
from pathlib import Path

import yaml

from satgonetem_gui.adapters.environment_doctor import listen_address, required_images
from satgonetem_gui.resources import GONETEM_CONFIG_PATH

REPO_ROOT = Path(__file__).resolve().parent.parent
DOCKERFILE = REPO_ROOT / "Dockerfile"
COMPOSE_FILE = REPO_ROOT / "docker-compose.yml"
DOCKERIGNORE = REPO_ROOT / ".dockerignore"
ALL_IN_ONE_DIR = REPO_ROOT / "docker" / "all-in-one"
ENTRYPOINT = ALL_IN_ONE_DIR / "entrypoint.sh"
GONETEM_CONFIG = ALL_IN_ONE_DIR / "config.yaml"
SYSCTL_CONFIG = ALL_IN_ONE_DIR / "99-custom-network.conf"
README = REPO_ROOT / "README.md"

IMAGE = "jariassuarez/sgnt:gui"
IMAGE_VERSION = "0.6.0"


def _write_executable(path: Path, body: str) -> None:
    path.write_text(body, encoding="utf-8")
    path.chmod(path.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)


def _make_stub_env(
    tmp_path: Path,
    *,
    present_images: tuple[str, ...] = (),
    dockerd_exits: bool = False,
    docker_ready: bool = True,
    stale_container: str = "",
) -> tuple[dict[str, str], Path]:
    """Create stub binaries for dockerd, docker, gonetem-server, sysctl, and python."""
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    log_file = tmp_path / "calls.log"
    data_dir = tmp_path / "data"
    netns_dir = tmp_path / "netns"
    pidfile = tmp_path / "docker.pid"
    ready_flag = tmp_path / "docker.ready"
    present_file = tmp_path / "present-images.txt"
    present_file.write_text(
        "\n".join(present_images) + ("\n" if present_images else ""),
        encoding="utf-8",
    )

    log_q = shlex.quote(str(log_file))
    ready_q = shlex.quote(str(ready_flag))
    present_q = shlex.quote(str(present_file))
    stale_q = shlex.quote(stale_container)

    if dockerd_exits:
        dockerd_body = f"""#!/usr/bin/env bash
LOG={log_q}
printf 'dockerd %s\\n' "$*" >> "$LOG"
printf 'dockerd failed to start\\n' >&2
exit 1
"""
    else:
        ready_line = f"touch {ready_q}\n" if docker_ready else ""
        dockerd_body = f"""#!/usr/bin/env bash
LOG={log_q}
printf 'dockerd %s\\n' "$*" >> "$LOG"
{ready_line}trap 'printf "dockerd SIGTERM\\n" >> "$LOG"; exit 0' TERM INT
while true; do sleep 0.05; done
"""

    if docker_ready:
        info_body = '[[ -f "$READY" ]] && exit 0 || exit 1'
    else:
        info_body = "exit 1"

    docker_body = f"""#!/usr/bin/env bash
LOG={log_q}
READY={ready_q}
PRESENT={present_q}
STALE={stale_q}
printf 'docker %s\\n' "$*" >> "$LOG"
case "$1" in
  info)
    {info_body}
    ;;
  image)
    if [[ "$2" == "inspect" ]]; then
      grep -Fxq -- "$3" "$PRESENT" && exit 0
      exit 1
    fi
    ;;
  ps)
    [[ -n "$STALE" ]] && printf '%s\\n' "$STALE"
    exit 0
    ;;
  pull)
    exit 0
    ;;
  rm)
    exit 0
    ;;
esac
exit 0
"""

    sysctl_body = f"""#!/usr/bin/env bash
LOG={log_q}
printf 'sysctl %s\\n' "$*" >> "$LOG"
exit 0
"""

    server_body = f"""#!/usr/bin/env bash
LOG={log_q}
printf 'gonetem-server %s\\n' "$*" >> "$LOG"
trap 'printf "gonetem-server SIGTERM\\n" >> "$LOG"; exit 0' TERM INT
while true; do sleep 0.05; done
"""

    python_body = f"""#!/usr/bin/env bash
LOG={log_q}
printf 'python %s\\n' "$*" >> "$LOG"
printf 'python-env %s %s %s\\n' "${{SATGONETEM_GUI_HOST:-}}" "${{SATGONETEM_GUI_PORT:-}}" "${{SATGONETEM_GUI_SAVE_ROOT:-}}" >> "$LOG"
trap 'printf "python SIGTERM\\n" >> "$LOG"; exit 0' TERM INT
while true; do sleep 0.05; done
"""

    _write_executable(bin_dir / "dockerd", dockerd_body)
    _write_executable(bin_dir / "docker", docker_body)
    _write_executable(bin_dir / "sysctl", sysctl_body)
    _write_executable(bin_dir / "gonetem-server", server_body)
    _write_executable(bin_dir / "python", python_body)

    env = {key: value for key, value in os.environ.items() if not key.startswith("SATGONETEM_GUI_")}
    env["PATH"] = f"{bin_dir}:{env.get('PATH', '')}"
    env["SATGONETEM_GUI_DATA_DIR"] = str(data_dir)
    env["SATGONETEM_GUI_NETNS_DIR"] = str(netns_dir)
    env["SATGONETEM_GUI_DOCKERD_PIDFILE"] = str(pidfile)
    env["SATGONETEM_GUI_DOCKERD_TIMEOUT"] = "5"
    return env, log_file


def _read_lines(log_file: Path) -> list[str]:
    if not log_file.exists():
        return []
    return log_file.read_text(encoding="utf-8").splitlines()


def _wait_for_log(log_file: Path, needle: str, proc: subprocess.Popen[str]) -> None:
    deadline = time.monotonic() + 5.0
    while time.monotonic() < deadline:
        if any(needle in line for line in _read_lines(log_file)):
            return
        if proc.poll() is not None:
            break
        time.sleep(0.02)
    raise AssertionError(
        f"timed out waiting for {needle!r}; process rc={proc.poll()}; "
        f"calls={_read_lines(log_file)!r}"
    )


@contextlib.contextmanager
def _entrypoint_process(tmp_path: Path, env: dict[str, str]):
    stdout_path = tmp_path / "entrypoint.stdout"
    stderr_path = tmp_path / "entrypoint.stderr"
    with (
        stdout_path.open("w", encoding="utf-8") as stdout,
        stderr_path.open("w", encoding="utf-8") as stderr,
    ):
        proc = subprocess.Popen(
            ["bash", str(ENTRYPOINT)],
            env=env,
            stdout=stdout,
            stderr=stderr,
            text=True,
        )
        try:
            yield proc, stdout_path, stderr_path
        finally:
            if proc.poll() is None:
                proc.kill()
                proc.wait(timeout=5.0)


def _start_and_stop(tmp_path: Path, env: dict[str, str]) -> tuple[int, list[str], str]:
    with _entrypoint_process(tmp_path, env) as (proc, _stdout, stderr_path):
        _wait_for_log(tmp_path / "calls.log", "python -m satgonetem_gui.main", proc)
        proc.send_signal(signal.SIGTERM)
        returncode = proc.wait(timeout=10.0)
        stderr = stderr_path.read_text(encoding="utf-8")
    return returncode, _read_lines(tmp_path / "calls.log"), stderr


def _expected_pull_images() -> set[str]:
    config = yaml.safe_load(GONETEM_CONFIG.read_text(encoding="utf-8"))
    expected: set[str] = set()
    for image in [*required_images(config), "mroy31/gonetem-ovs"]:
        last = image.rsplit("/", 1)[-1]
        if ":" in last or "@" in last:
            expected.add(image)
        else:
            expected.add(f"{image}:{IMAGE_VERSION}")
    return expected


def test_all_in_one_files_exist() -> None:
    assert DOCKERFILE.is_file()
    assert COMPOSE_FILE.is_file()
    assert DOCKERIGNORE.is_file()
    assert GONETEM_CONFIG.is_file()
    assert SYSCTL_CONFIG.is_file()
    assert ENTRYPOINT.is_file()
    assert os.access(ENTRYPOINT, os.X_OK)


def test_entrypoint_bash_syntax() -> None:
    assert shutil.which("bash") is not None
    result = subprocess.run(["bash", "-n", str(ENTRYPOINT)], capture_output=True, text=True)
    assert result.returncode == 0, result.stderr


def _compose_environment(raw: object) -> dict[str, str]:
    if isinstance(raw, dict):
        return {str(key): str(value) for key, value in raw.items()}
    env: dict[str, str] = {}
    for entry in raw or []:  # type: ignore[union-attr]
        key, _, value = str(entry).partition("=")
        env[key] = value
    return env


def test_docker_compose_contract() -> None:
    compose = yaml.safe_load(COMPOSE_FILE.read_text(encoding="utf-8"))
    service = compose["services"]["satgonetem-gui"]
    assert service["image"] == IMAGE
    assert service["build"]["context"] == "."
    assert service["privileged"] is True
    assert service["restart"] == "unless-stopped"
    assert service["stop_grace_period"] == "30s"
    ports = [str(port) for port in service["ports"]]
    assert any(port.endswith(":8000") for port in ports)
    assert any("127.0.0.1" in port for port in ports)
    volumes = [str(volume) for volume in service["volumes"]]
    assert any(volume.endswith(":/var/lib/docker") for volume in volumes)
    assert any(volume.endswith(":/data") for volume in volumes)
    for name in ("satgonetem-gui-docker", "satgonetem-gui-data"):
        assert name in compose["volumes"]

    env = _compose_environment(service["environment"])
    assert env["SATGONETEM_GUI_PULL_IMAGES"] == "${SATGONETEM_GUI_PULL_IMAGES:-core}"
    assert env["SATGONETEM_GUI_IMAGE_VERSION"] == "${SATGONETEM_GUI_IMAGE_VERSION:-0.6.0}"
    assert (
        env["SATGONETEM_GUI_DOCKERD_STORAGE_DRIVER"]
        == "${SATGONETEM_GUI_DOCKERD_STORAGE_DRIVER:-overlay2}"
    )
    assert env["SATGONETEM_GUI_DOCKERD_TIMEOUT"] == "${SATGONETEM_GUI_DOCKERD_TIMEOUT:-60}"
    assert env["SATGONETEM_GUI_ALLOWED_HOSTS"] == "${SATGONETEM_GUI_ALLOWED_HOSTS:-}"


def test_dockerfile_contract() -> None:
    text = DOCKERFILE.read_text(encoding="utf-8")
    assert "ARG GONETEM_REF=v1.0.0" in text
    assert "FROM ${GO_IMAGE} AS gonetem-builder" in text
    assert "FROM ${PYTHON_IMAGE} AS gui-builder" in text
    assert "FROM ${PYTHON_IMAGE} AS runtime" in text
    assert "uv sync --locked --no-dev --no-editable" in text
    assert "SATGONETEM_GUI_HOST=0.0.0.0" in text
    assert "SATGONETEM_GUI_PORT=8000" in text
    assert "SATGONETEM_GUI_SAVE_ROOT=/data/projects" in text
    assert "EXPOSE 8000" in text
    assert 'VOLUME ["/var/lib/docker", "/data"]' in text
    assert "COPY docker/all-in-one/config.yaml /etc/gonetem/config.yaml" in text
    assert "COPY docker/all-in-one/entrypoint.sh /usr/local/bin/entrypoint.sh" in text
    assert "HEALTHCHECK" in text
    assert 'ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/entrypoint.sh"]' in text


def test_dockerignore_excludes_local_artifacts() -> None:
    patterns = {
        line.strip()
        for line in DOCKERIGNORE.read_text(encoding="utf-8").splitlines()
        if line.strip() and not line.strip().startswith("#")
    }
    for expected in (".git", ".venv", "node_modules", "tests", "e2e", "js-tests", "build", "dist"):
        assert expected in patterns


def test_gonetem_config_matches_gui_bundled_images() -> None:
    config = yaml.safe_load(GONETEM_CONFIG.read_text(encoding="utf-8"))
    with GONETEM_CONFIG_PATH.open(encoding="utf-8") as handle:
        bundled = yaml.safe_load(handle)
    assert required_images(config) == required_images(bundled)
    assert listen_address(config) == ("127.0.0.1", 10110)
    assert config["tls"]["enabled"] is False
    assert config["workdir"] == "/data/workdir"
    assert config["update"]["enabled"] is False
    extra_types = {node["type"] for node in config["docker"]["extraNodes"]}
    assert extra_types == {"satellite", "gndstation"}


def test_entrypoint_pulls_missing_images_and_starts_stack(tmp_path: Path) -> None:
    present = "mroy31/gonetem-frr:0.6.0"
    env, log_file = _make_stub_env(
        tmp_path,
        present_images=(present,),
        stale_container="stale123",
    )

    returncode, lines, stderr = _start_and_stop(tmp_path, env)
    assert returncode == 0

    pulls = {line.removeprefix("docker pull ") for line in lines if line.startswith("docker pull ")}
    assert pulls == _expected_pull_images() - {present}

    inspected = {
        line.rsplit(" ", 1)[-1] for line in lines if line.startswith("docker image inspect ")
    }
    assert inspected == _expected_pull_images()

    assert "docker ps -aq --filter status=exited --filter name=^/ntm" in lines
    assert "docker rm -f stale123" in lines
    assert "gonetem-server -conf-file /etc/gonetem/config.yaml" in lines
    assert "python -m satgonetem_gui.main" in lines
    assert f"python-env 0.0.0.0 8000 {tmp_path / 'data' / 'projects'}" in lines
    assert (tmp_path / "data" / "workdir").is_dir()
    assert (tmp_path / "data" / "projects").is_dir()
    assert (tmp_path / "netns").is_dir()

    dockerd_idx = next(
        i for i, line in enumerate(lines) if line.startswith("dockerd --storage-driver=overlay2")
    )
    pull_idx = next(i for i, line in enumerate(lines) if line.startswith("docker pull "))
    server_idx = next(i for i, line in enumerate(lines) if line.startswith("gonetem-server "))
    gui_idx = lines.index("python -m satgonetem_gui.main")
    assert dockerd_idx < pull_idx
    assert pull_idx < server_idx
    assert pull_idx < gui_idx
    assert stderr.index("Starting gonetem-server") < stderr.index("Starting SatGoNetEm GUI")

    stop_gui = lines.index("python SIGTERM")
    stop_server = lines.index("gonetem-server SIGTERM")
    stop_dockerd = lines.index("dockerd SIGTERM")
    assert stop_gui < stop_server < stop_dockerd


def test_entrypoint_skips_pulls_when_none(tmp_path: Path) -> None:
    env, log_file = _make_stub_env(tmp_path)
    env["SATGONETEM_GUI_PULL_IMAGES"] = "none"

    returncode, lines, _stderr = _start_and_stop(tmp_path, env)
    assert returncode == 0
    assert not any(line.startswith(("docker pull ", "docker image inspect ")) for line in lines)
    assert "gonetem-server -conf-file /etc/gonetem/config.yaml" in lines
    assert "python -m satgonetem_gui.main" in lines


def test_entrypoint_warns_on_unknown_pull_mode(tmp_path: Path) -> None:
    env, _log_file = _make_stub_env(tmp_path)
    env["SATGONETEM_GUI_PULL_IMAGES"] = "bogus"

    returncode, lines, stderr = _start_and_stop(tmp_path, env)
    assert returncode == 0
    assert "unknown SATGONETEM_GUI_PULL_IMAGES='bogus'; defaulting to 'core'" in stderr
    pulls = {line.removeprefix("docker pull ") for line in lines if line.startswith("docker pull ")}
    assert pulls == _expected_pull_images()


def test_entrypoint_fails_if_dockerd_exits_prematurely(tmp_path: Path) -> None:
    env, log_file = _make_stub_env(tmp_path, dockerd_exits=True)

    result = subprocess.run(
        ["bash", str(ENTRYPOINT)],
        env=env,
        capture_output=True,
        text=True,
        timeout=15,
    )
    assert result.returncode != 0
    assert "inner dockerd exited prematurely" in result.stderr
    lines = _read_lines(log_file)
    assert not any(line.startswith("gonetem-server ") for line in lines)
    assert not any(line == "python -m satgonetem_gui.main" for line in lines)


def test_entrypoint_fails_if_dockerd_is_never_ready(tmp_path: Path) -> None:
    env, log_file = _make_stub_env(tmp_path, docker_ready=False)
    env["SATGONETEM_GUI_DOCKERD_TIMEOUT"] = "1"

    result = subprocess.run(
        ["bash", str(ENTRYPOINT)],
        env=env,
        capture_output=True,
        text=True,
        timeout=15,
    )
    assert result.returncode != 0
    assert "inner dockerd did not become ready within 1s" in result.stderr
    lines = _read_lines(log_file)
    assert "dockerd SIGTERM" in lines
    assert not any(line.startswith("gonetem-server ") for line in lines)


def test_readme_recommends_run_methods_in_order() -> None:
    text = README.read_text(encoding="utf-8")
    docker_run = text.index("docker run")
    compose_up = text.index("docker compose up -d")
    local_python = text.index("python -m satgonetem_gui.main")
    assert docker_run < compose_up < local_python
