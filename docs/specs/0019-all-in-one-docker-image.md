# 0019 — Self-contained all-in-one Docker image

Status: accepted

## Context

Running SatGoNetem GUI today requires Python 3.10+, a local virtual
environment, the pinned SatGoNetem core, a running GoNetEm server, Docker, and
manually pulled node images. Operators want a single published image
(`jariassuarez/sgnt:gui`) that starts the GUI, GoNetEm, and its own Docker
daemon, and pulls the node images it needs. `docker run ... jariassuarez/sgnt:gui`
and `docker compose up -d` should both work without host Python setup.

SatGoNetem v0.5.0 talks to `gonetem-server` over gRPC at `localhost:10110` and
uses Docker for node containers. The GUI talks to Docker through the Python SDK
and probes the bundled GoNetEm config for required images.

## Requirements

- Add a multi-stage `Dockerfile` that builds the GoNetEm server/console from
  the pinned SatGoNetEm GoNetEm fork tag (`v1.0.0`), installs the GUI Python
  package from the locked `uv.lock` (SatGoNetEm pinned to `v0.5.0`), and bundles
  Docker Engine (DinD), `tini`, and the namespace/networking tools.
- Run the image as one privileged container:
  - start an inner Docker daemon (`overlay2` by default);
  - remove stale exited GoNetEm containers (`ntm` prefix);
  - pull missing node images (`mroy31/gonetem-{frr,host,server,ovs,bmv2}:0.6.0`,
    `jariassuarez/sgnt:satellite`, `jariassuarez/sgnt:ground-station`), skipping
    cached images;
  - start `gonetem-server` on `127.0.0.1:10110` with a bundled config whose
    images match the GUI's bundled GoNetEm config;
  - start the GUI on `0.0.0.0:8000` with `SATGONETEM_GUI_SAVE_ROOT=/data/projects`;
  - stop GUI, GoNetEm, then dockerd in that order on `SIGTERM`.
- Persist `/var/lib/docker` and `/data` as volumes and expose port 8000.
- Make image pulling configurable with `SATGONETEM_GUI_PULL_IMAGES=core|all|none`
  (default `core`), with `SATGONETEM_GUI_PULL_IMAGES=none` for offline use.
- Provide a `docker-compose.yml` using `image: jariassuarez/sgnt:gui` with a
  `build` section so `docker compose up -d` pulls the published image or builds
  it when unavailable locally; bind to `127.0.0.1:8000` by default.
- Add a health check that verifies the inner Docker daemon, the GUI HTTP port,
  and the GoNetEm gRPC port.
- Document the recommended run methods in order: (1) `docker run`, (2)
  `docker compose up -d`, (3) local Python environment.

## Acceptance criteria

- `docker run --privileged -p 127.0.0.1:8000:8000 -v ... jariassuarez/sgnt:gui`
  serves the GUI at `http://localhost:8000`.
- `docker compose up -d` pulls `jariassuarez/sgnt:gui` when published, or builds
  it when absent; `docker compose up -d --build` rebuilds locally.
- On first start the entrypoint pulls all declared node images; on later starts
  cached images are not pulled again.
- `gonetem-server --conf-file /etc/gonetem/config.yaml` listens on
  `127.0.0.1:10110`; the GUI preflight reports storage, Docker, images, and
  GoNetEm as reachable.
- The entrypoint exits non-zero with a clear message if dockerd does not become
  ready or exits prematurely.
- `SIGTERM` stops the GUI, `gonetem-server`, and dockerd without leaking child
  processes.
- Contract tests cover the Dockerfile/compose/entrypoint files, image-pull
  behavior, configuration consistency with the GUI's bundled GoNetEm config,
  failure paths, and shutdown order.

## Edge cases and error paths

- dockerd exits before becoming ready or exceeds the readiness timeout.
- Unknown or empty `SATGONETEM_GUI_PULL_IMAGES` falls back to `core` with a
  warning; `none` skips all pulls.
- Image already present in the inner Docker store is not pulled.
- A child process (GUI or `gonetem-server`) exits unexpectedly; the entrypoint
  tears down the remaining processes.
- Stale exited GoNetEm containers from a previous run are removed at startup.
- Host port/bind overrides via `SATGONETEM_GUI_HOST_BIND`,
  `SATGONETEM_GUI_HOST_PORT`, and `SATGONETEM_GUI_HOST` (inside the container);
  non-loopback access still needs `SATGONETEM_GUI_ALLOWED_HOSTS`.
- Offline hosts can set `SATGONETEM_GUI_PULL_IMAGES=none`.

## Non-goals

- TLS termination for the GUI; the container binds to loopback on the host by
  default and trusts the local operator.
- Publishing to Docker Hub automatically (maintainers push
  `jariassuarez/sgnt:gui` manually).
- Rootless Docker/Podman support, non-Linux hosts, or removing the need for
  `--privileged`.
- A multi-container sidecar deployment; the single-container DinD model matches
  the GoNetEm all-in-one image.

## Validation

- `uv run pytest tests/test_all_in_one_docker.py -q` with stubbed binaries for
  dockerd, docker, `gonetem-server`, and the GUI process.
- `uv run pytest -q` and coverage gate, `uv run ruff check .`,
  `uv run ruff format --check tests`, `npm run test:js`.
- `docker compose config --quiet` and a local `docker build` of the image; a
  privileged container smoke run where the host permits nested Docker.

## Decisions and open questions

- Reuse the GoNetEm all-in-one DinD layout (dockerd + `gonetem-server` in one
  container) and extend it with the GUI and its Python environment.
- Pin GoNetEm source at tag `v1.0.0` and node images at `0.6.0`; see
  [ADR 0008](../adr/0008-all-in-one-docker-image.md).
