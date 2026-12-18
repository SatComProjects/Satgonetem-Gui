# 0008 — All-in-one Docker image with an inner Docker daemon

Status: accepted

## Context

SatGoNetEm GUI needs three cooperating processes: the FastAPI GUI, the
`gonetem-server` gRPC daemon, and a Docker daemon that runs satellite and
ground-station containers. SatGoNetem v0.5.0 expects GoNetEm at
`localhost:10110` and Docker through the local socket. Operators want a single
image that can be started with `docker run jariassuarez/sgnt:gui` or
`docker compose up -d`, automatically pulling the node images it needs.

The SatGoNetEm GoNetEm fork and TrafficLab both use the same all-in-one pattern:
a privileged container starts an inner `dockerd`, pulls node images, and runs
the server in the same container.

## Decision

1. Build one image with three stages:
   - a Go builder that clones the pinned SatGoNetEm GoNetEm fork tag
     (`v1.0.0`) and builds `gonetem-server`/`gonetem-console`;
   - a Python builder that installs the GUI from `uv.lock`
     (`uv sync --locked --no-dev --no-editable`), preserving the SatGoNetEm
     `v0.5.0` pin;
   - a runtime stage bundling Docker Engine, `tini`, and the Go binaries.
2. Start everything from one entrypoint: inner `dockerd` → image pulls →
   `gonetem-server` on loopback `127.0.0.1:10110` → GUI on `0.0.0.0:8000`.
   The entrypoint supervises both children and shuts them down in reverse order
   on `SIGTERM`.
3. Persist Docker state at `/var/lib/docker` and projects/GoNetEm workdir at
   `/data`. Publish only port 8000, bound to `127.0.0.1` by default in Compose.
4. Keep the node image list in sync with the GUI's bundled GoNetEm config and
   pull it with `SATGONETEM_GUI_PULL_IMAGES=core` (default), `all`, or `none`.
5. Compose specifies both `image: jariassuarez/sgnt:gui` and `build: .` so it
   pulls the published image or falls back to a local build.

## Consequences

- The container must run `--privileged` on Linux with the `veth`, `sch_netem`,
  `sch_tbf`, and `openvswitch` kernel support; it is not a portable rootless
  deployment.
- First start downloads the node images (roughly 1 GB) before the GUI starts;
  `SATGONETEM_GUI_PULL_IMAGES=none` supports offline runs with preloaded images.
- The image is larger than a GUI-only image because it carries Docker Engine,
  GoNetEm binaries, and the Python scientific stack from `uv.lock`.
- The GUI preflight checks remain meaningful inside the container: project
  storage, inner Docker, images, and GoNetEm all resolve locally.
- Contracts are covered by `tests/test_all_in_one_docker.py` using stubbed
  binaries; real nested Docker remains a manual host check.

## Alternatives considered

- **Two containers (GoNetEm + GUI) sharing the host Docker socket.** Rejected
  for the default run path: it requires host Docker socket mounts, host-pull
  coordination, and GoNetEm config/host networking; the single DinD image
  matches the existing GoNetEm and TrafficLab deployment and works with a
  plain `docker run`.
- **Pull a prebuilt GoNetEm image at runtime instead of building binaries.**
  Rejected: the GoNetEm all-in-one server image is not published to a registry,
  and building from a pinned tag gives reproducible, self-contained binaries.
- **Use `pip install .` instead of `uv sync --locked`.** Rejected: it would
  resolve floating transitive versions and diverge from the locked environment.
- **Bind the GUI to `127.0.0.1` inside the container.** Rejected: Docker port
  publishing cannot reach a loopback-only listener inside the container; the
  host side stays loopback-only via Compose's port binding and the existing
  Host/Origin guards.

## Related documents

- [0019 — Self-contained all-in-one Docker image](../specs/0019-all-in-one-docker-image.md)
- [0006 — Preflight diagnostics and honest build phases](0006-preflight-and-build-phases.md)
- [Architecture and test baseline](../architecture.md)
