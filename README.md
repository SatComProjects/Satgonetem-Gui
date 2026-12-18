# SatGoNetem GUI

A web-based control panel for the [SatGoNetem](https://github.com/satcomprojects/satgonetem) satellite constellation network emulation framework. This GUI lets you design, visualise, and interact with emulated LEO/MEO satellite topologies using GoNetem containers.

## Features

| Feature | Description |
|---------|-------------|
| **Project Builder** | Define Walker orbit shells and ground stations through a guided form. |
| **3D World View** | Interactive CesiumJS globe with a node inspector, link isolation, coverage, and simulation playback. |
| **Simulation Controls** | Play, pause, step, reset, seek, and change the playback speed of the emulated constellation. |
| **Node Explorer** | Search, filter, sort, favorite, and inspect satellites and ground stations with per-node links. |
| **Link Metrics** | Inspect link delay, capacity, and active state; Globe link width scales with capacity. |
| **Readiness Checks** | Preflight storage, Docker, image, and GoNetEm checks plus a rough container/memory estimate. |
| **Project Workspace** | List, reopen, save in place, duplicate, and delete projects under the configured save root. |
| **Usage Link Colors** | Opt-in World View link coloring from green (idle) to red (at/above capacity). |
| **Keyboard Shortcuts** | Skip link, active navigation, `?` help, and `g`-prefix page navigation. |
| **Connectivity Matrix** | Ping every ordered pair of addressable nodes with a loss/RTT heatmap and CSV/JSON export. |
| **Coverage Analytics** | Snapshot Earth coverage at a chosen elevation mask, per shell and per ground station. |
| **Link Budget Workbench** | Compute a one-way RF budget and Shannon/MODCOD capacity with a full breakdown. |
| **Topology Export & Health** | Structural graph checks plus JSON, DOT, and GraphML exports. |
| **Network Topology Graph** | Deterministic 2D graph with filters, edge metrics, partitions, path highlighting, inspector, and timestamp comparison. |
| **Experiment Runs** | Build scenarios from forms or YAML, run them, and keep manifests, metrics, results, and reports on the server. |
| **Forwarding Paths** | Trace a diagnostic hop-by-hop path between nodes and highlight it on the globe. |
| **Traffic Generator** | Run `iperf3`, `ping`, and `hping3` flows with multi-source/multi-destination all-pairs generation, automatic iperf3 ports, saved presets, endpoint swap, clone, replay, and a queued job system. |
| **Traffic Monitor** | Live per-link/node throughput, utilization, configured delay/loss/jitter, charts, and CSV/JSON export. |
| **Throughput Matrix** | Bounded iperf3 N×N pair matrix with a heatmap and CSV/JSON export. |
| **Experiment History** | Reopen, compare, and export recent completed runs from browser-local storage. |
| **Routing Control** | Apply Static/Dijkstra, OSPF, IS-IS, or SR-MPLS routing across the emulated topology. |
| **GoNetem Integration** | Start and stop Dockerised network nodes directly from the web UI. |
| **Save / Load** | Export and import projects as JSON files. |

## Requirements

- Linux with Docker and permission to run a `--privileged` container (for the
  all-in-one image; kernel support for `veth`, `sch_netem`, `sch_tbf`, and
  `openvswitch`)
- Python >= 3.10 (CI runs 3.12) for the local installation
- Node >= 24 for the frontend tooling and test suites
- SatGoNetEm **v0.5.0** (pinned Git tag)
- A modern web browser with WebGL support (for the 3D globe; unsupported
  browsers get a fallback message)

## Installation

The supported development path uses [uv](https://github.com/astral-sh/uv) with
the committed lock file:

```bash
uv sync --locked --extra dev
```

SatGoNetEm enters through a PEP 508 direct URL pinned to the `v0.5.0` tag in
`pyproject.toml`; `uv.lock` records the resolved commit.

For a plain virtual environment, `pip` resolves the same direct Git URL, which
requires `git` and network access:

```bash
python -m venv .venv
source .venv/bin/activate
pip install -e .
```

## Running the Application

Three supported ways to run the GUI, in recommended order:

### 1. Docker (`docker run`)

The `jariassuarez/sgnt:gui` image bundles the GUI, SatGoNetEm, `gonetem-server`,
and an inner Docker daemon. On first start it pulls the node images it needs
(`SATGONETEM_GUI_PULL_IMAGES=core`, the default), then starts GoNetEm on
`127.0.0.1:10110` inside the container and the GUI on port 8000.

```bash
docker run -d --name satgonetem-gui --privileged --restart unless-stopped \
  -p 127.0.0.1:8000:8000 \
  -v satgonetem-gui-docker:/var/lib/docker \
  -v satgonetem-gui-data:/data \
  jariassuarez/sgnt:gui
docker logs -f satgonetem-gui
```

Open **http://localhost:8000** once the logs report the GUI is starting.
`/var/lib/docker` caches the inner Docker images and `/data` keeps projects and
GoNetEm workdir state. Set `SATGONETEM_GUI_PULL_IMAGES=none` for offline hosts
whose image store is already populated. To build the image from a checkout
instead of pulling it, run `docker build -t jariassuarez/sgnt:gui .` first.

### 2. Docker Compose (`docker compose up -d`)

From a checkout of this repository:

```bash
docker compose up -d            # pulls jariassuarez/sgnt:gui, or builds it if unavailable
docker compose up -d --build    # force a local rebuild from the Dockerfile
docker logs -f satgonetem-gui
```

Compose publishes the GUI on `127.0.0.1:8000` by default and mounts the
`satgonetem-gui-docker` and `satgonetem-gui-data` named volumes. Override the
host binding with `SATGONETEM_GUI_HOST_BIND` and `SATGONETEM_GUI_HOST_PORT`.
Stop it with `docker compose down` (add `-v` to also delete the volumes and
their cached images/projects).

The image and its entrypoint accept these container settings (also forwarded by
Compose):

| Variable | Default | Purpose |
|----------|---------|---------|
| `SATGONETEM_GUI_PULL_IMAGES` | `core` | Pull all required node images (`core`/`all`), or `none` to skip pulls. |
| `SATGONETEM_GUI_IMAGE_VERSION` | `0.6.0` | Tag used for untagged `mroy31/gonetem-*` node images. |
| `SATGONETEM_GUI_DOCKERD_TIMEOUT` | `60` | Seconds to wait for the inner Docker daemon. |
| `SATGONETEM_GUI_DOCKERD_STORAGE_DRIVER` | `overlay2` | Storage driver for the inner Docker daemon. |
| `SATGONETEM_GUI_ALLOWED_HOSTS` | empty | Extra allowed `Host` names (comma-separated). |

Inside the container the image sets `SATGONETEM_GUI_HOST=0.0.0.0`,
`SATGONETEM_GUI_PORT=8000`, and `SATGONETEM_GUI_SAVE_ROOT=/data/projects`.

### 3. Local Python

Install the project first (see [Installation](#installation)), then start the
web server with:

```bash
python -m satgonetem_gui.main
```

or

```bash
python satgonetem_gui/main.py
```

The GUI will be available at **http://localhost:8000**.

FastAPI auto-generated API documentation can be found at **http://localhost:8000/docs**.

## Project Structure

```
satgonetem_gui/
├── app.py              # create_app factory and composition root
├── main.py             # Entry point (uvicorn runner + settings)
├── dependencies.py     # FastAPI service injection
├── config.py           # Host, port, and save-root settings
├── schemas.py          # Pydantic request/response models
├── errors.py           # Shared API error envelope
├── state.py            # Per-application project/runtime state
├── routes/             # Page, project, topology, routing, simulation, traffic APIs
├── services/           # Use-case orchestration and job registry
├── adapters/           # SatGoNetem topology (including simulation) and traffic adapters
├── ground_stations.py  # Ground-station CSV parsing/writing
├── serializers.py      # Traffic result shaping
├── storage.py          # Data-file and save-path policy
├── data/               # Bundled presets and sample GoNetem config
├── static/             # ES modules, CSS, and shared JS models
├── templates/          # Jinja2 HTML templates
│   └── base.html       # Shared layout with navigation
tests/                  # pytest suite (10x10 in-process topology)
js-tests/               # Vitest unit tests for pure frontend models
e2e/                    # Playwright page smoke tests
docs/                   # Architecture notes and test baseline
package.json            # Frontend test/tooling manifest
Dockerfile              # All-in-one image (GoNetEm + GUI + inner dockerd)
docker-compose.yml      # Published-image/local-build Compose wrapper
docker/all-in-one/      # Entrypoint, GoNetEm config, and sysctl tuning
```

## Pages

| Path | Page |
|------|------|
| `/` | Dashboard — constellation statistics, simulation playback, GoNetem status, routing controls |
| `/world` | 3D Globe — visualisation, node inspector, link delete/restore, link isolation, playback, and path highlighting |
| `/nodes` | Node Explorer — search, filter, sort, favorite, inspect, trace paths, check health, and export |
| `/topology` | Network Topology — graph of nodes/links with filters, partitions, path highlight, and inspector |
| `/traffic` | Traffic Generator — multi-endpoint all-pairs flows, automatic ports, presets, swap, queued jobs, history, and replay |
| `/monitor` | Traffic Monitor — live link/node throughput, configured metrics, and export |
| `/matrix` | Traffic Matrix — bounded pair throughput heatmap and export |
| `/new_project` | New Project — build a constellation from scratch |
| `/projects` | Projects — list, reopen, save, duplicate, and delete workspace projects |
| `/connectivity` | Connectivity Matrix — full-mesh loss/RTT heatmap with exports |
| `/coverage` | Coverage Analytics — elevation-mask coverage, shells, and station visibility |
| `/link-budget` | Link Budget — one-way RF budget and capacity calculator |
| `/experiments` | Experiments — run scenarios and download server-side artifacts |
| `/ground_stations` | Ground Station Editor — manage ground station presets |
| `/docs` | API Documentation — auto-generated Swagger UI |

## Simulation Controls

The Dashboard and World View expose transport controls for the core simulation
loop: start/pause, single step, reset to the first step, seek to an absolute
step, and faster/slower playback. Step, reset, and seek require the loop to be
paused. Playback still updates satellite positions with containers stopped;
routing and traffic changes require GoNetEm to be running. A failed loop tick
is shown in the panel without stopping the loop.

## Satellite Traffic Endpoints

Satellites are not traffic endpoints by default. On the Traffic page, enable
**Include satellites as traffic endpoints** to expose every satellite as a
source or destination; the Nodes page can toggle one satellite at a time. The
setting is session-scoped for normal Walker projects because SatGoNetEm
v0.3.2 persists the addressable flag only in runtime-state projects. Re-enable
it after loading or replacing a Walker project. If addressing and routing are
already applied, re-apply them before running traffic so the new endpoints
receive routes.

## Traffic Generation

The Traffic Generator accepts multiple sources and multiple destinations.
**Add to Queue** and **Run Now** create one queued flow for every ordered
source-to-destination pair, including self-pairs, using the shared tool
parameters. One action generates at most 100 pairs, and generated flows start
0.1 seconds apart. iperf3 server ports are assigned automatically per flow; the
hping3 destination port stays a packet parameter. Because 0 Mbps is unlimited,
multi-flow UDP runs require a finite bandwidth so the flows do not saturate the
links and break iperf3's control connection.

## Traffic Monitor

The Monitor page samples `/api/links/usage`, `/api/links`, and `/api/status`
every two seconds while GoNetEm runs. It retains up to 300 in-browser samples
and shows per-link throughput, utilization, capacity, delay, configured loss,
and jitter, plus per-node aggregates and a total-throughput chart. Pause, resume,
clear, and CSV/JSON export are available; the "containers stopped" state is
shown explicitly. The monitor is read-only and does not start flows.

## Throughput Matrix

The Matrix page runs short iperf3 flows between 2–12 selected traffic endpoints
(132 ordered pairs maximum) with 1–4 concurrent flows, 1–10 s durations, and two
concurrent jobs. It requires running GoNetEm containers and applied addressing;
runs inject traffic and can perturb the network. The N×N heatmap colors ordered-
pair throughput, per-pair failures are retained, and the matrix can be exported
as CSV or JSON. Pairs cannot be cancelled in this phase.

## Traffic Presets and Replay

The Traffic form can save the current tool, source and destination sets, and
options as a named preset in browser-local storage (up to 20, case-insensitive
names). Presets can be applied, overwritten, or deleted, and a Swap control
exchanges the source and destination sets. Queue items can be cloned as fresh
queued jobs, and completed browser-local history rows can be replayed into the
queue. Clones and replays never copy a job ID or start automatically.

## Experiment History

Completed traffic runs are copied into a compact browser-local ledger. Open
**History** in the floating Job Queue to reopen a result, delete a run, export
one run or the whole ledger as JSON/CSV, or compare two same-kind runs. The
comparison shows a summary table with Run B minus Run A deltas and a primary
series chart (iperf3 throughput or hping3 RTT).

Only successful runs are recorded. History is per-browser, retains at most 20
runs (about 2 MB), and samples long iperf3 interval arrays. It is lost if
browser storage is cleared; it is not a substitute for server-side provenance
or cross-machine sharing.

## Forwarding Paths

The Nodes page can trace a diagnostic path between any two topology nodes. The
hop table shows the link type and direction, distance, propagation delay, and
cumulative totals, plus the active routing method and preference. World View
has a matching Path control that highlights the route and dims unrelated links.

This is a **routing-graph snapshot, not the live forwarding table**: it is
computed from the public routing graph, and dynamic routing or an SR-MPLS
explicit path can install different forwarding state. Re-trace after changing
the topology, simulation step, or routing configuration.

## Link Metrics

`/api/links` includes propagation delay, capacity, and active state. Expand a
node in Node Explorer to see its Links table; on World View, line width scales
logarithmically with capacity and inactive links are red.

Utilization is not included yet: the pinned core's link monitor reads
`/tmp/interfaces` files, and that contract has not been verified against the
net-logger output. Capacity comes from the public `get_capacity()` value
(peer1/downlink for satellite-to-ground links); a zero or unavailable value is
shown as “Unknown”.

## Readiness Checks and Build Phases

The Dashboard and New Project pages run a bounded preflight check covering
project storage, the Docker daemon, required container images, and GoNetEm
server reachability. New Project also shows a rough estimate of satellites,
ground stations, containers, and memory (128 MB per container). Storage errors
block creation; Docker and GoNetEm problems are warnings because a project can
still be built in-process without running containers.

GoNetEm component images are published with version tags (for example
`0.6.0`). The image check matches repository-only entries in the bundled config
against any locally present tag, and the hint points at `gonetem-console pull`
rather than an untagged `docker pull`.

Project creation reports real lifecycle phases (`validating`, `building`,
`loading`, `finalizing`, `ready`, `error`) and elapsed time. When a phase has no
meaningful percentage, the progress bar is indeterminate instead of showing a
made-up number.

## Project Workspace

The Projects page lists JSON project files under `SATGONETEM_GUI_SAVE_ROOT`.
Projects are addressed by opaque IDs; the browser never sends a filesystem path.
From the page you can reopen a project, save the current project to the
workspace, update the current workspace file in place, duplicate a project file,
or delete one. Saving in place requires a project that was opened from or saved
to the workspace. Malformed JSON files are skipped with a visible warning.

## Connectivity Matrix

The Connectivity page runs a full-mesh ping check over selected addressable
ground stations and satellites. It requires GoNetEm containers and applied
addressing/routing. Runs are capped at 32 nodes and 2,000 ordered pairs, run in
the background, and render an N×N heatmap of packet loss and average RTT.
Completed jobs can be exported as CSV or JSON. The matrix is a snapshot; rerun
after topology or routing changes.

## Link Budget Workbench

The Link Budget page computes a one-way downlink or uplink budget from carrier
frequency, bandwidth, slant distance, elevation, ground-station coordinates,
and satellite/ground antenna parameters. It uses the SatGoNetem v0.3.2 RF chain
and reports capacity (Shannon or MODCOD), EIRP, G/T, free-space loss,
atmospheric attenuation, C/N₀, and C/N. It is a read-only what-if tool: applying
the budget to project GSL capacities and persisting it in project JSON is a
later phase.

## Coverage Analytics

The Coverage page computes a snapshot of the current topology at a chosen
minimum elevation (0–90°, default 10°) and grid resolution (0.25–10°, default
1°). It reports the overall covered percentage, per-shell contributions, and
the best satellite and elevation for each ground station. Requests are bounded
at 100,000,000 satellite-cells and 1,200,000 grid cells; a finer grid over a
large constellation is rejected with a request to use a coarser resolution.
Results are cached per project generation, simulation step, elevation,
resolution, and section toggles.

## Shell and Keyboard Shortcuts

Every page shares a skip link, a `<main>` landmark, active navigation, and a
focus-visible ring. The header `?` button (or the `?` key) opens a shortcuts
dialog; `g` followed by `d`, `w`, `n`, or `t` navigates to Dashboard, World
View, Nodes, or Traffic. Shortcuts are suppressed while typing or when a modal
owns focus. The floating traffic queue becomes a bottom sheet on narrow
screens.

## Node Explorer

The Nodes page filters the full node list by name, city, or type, sorts by name,
city, or type, and supports a favorites-only view. Favorite node names are kept
in browser-local storage and survive reloads. Filtering and sorting do not
change the five-second poll, path tracing, addressability controls, detail
expansion, or topology health card.

## Network Topology Graph

The Topology page renders a deterministic 2D graph of all satellites, ground
stations, and links. Satellites are grouped by orbital shell; ground stations
sit near the center. Filters cover shell, node type, and name/city/shell search;
edges expose delay, capacity, configured loss, and jitter. Connected components
are counted and can be color-highlighted, two nodes can be traced with the
routing endpoint, and clicking a node opens interfaces, IPs, and the routing
table. The graph updates on the shared five-second topology poll.

Observed steps are recorded automatically (deduplicated per step) into a bounded
in-memory history. Two recorded steps can be compared: added, removed, and
changed links and node additions/removals are listed in a diff table, with
green/red/amber edge highlighting and ghost lines for removed links whose
endpoints remain visible. History is cleared when the project changes and does
not seek the live simulation.

## World View Node Inspector

Clicking a satellite or ground station in World View opens an accessible side
panel with its coordinates, incident link counts by category, neighbors, and
the nearest peers by great-circle distance. **Isolate links** dims every link
not incident to the selected node until it is turned off or the panel is
closed. `/world?node=Sat12` deep-links to a node, and Node Explorer's detail
panel links back to World View. The link panel's **Delete** action brings both
endpoint interfaces down and then becomes **Restore**, which brings them back
up.

## Topology Export and Health

The Nodes page includes a Topology Health card. It reports isolated nodes,
incomplete or duplicate positions, zero or negative link capacity, negative
delay, self-links, and duplicate link pairs. Isolated nodes are informational
(a ground station out of view is normal); the other findings are warnings. The
same card exports the graph as JSON, Graphviz DOT, or GraphML through
`/api/topology/export`, with a 10,000,000-character envelope cap.

## Experiment Runs

The Experiments page runs a v0.3.2 YAML scenario in validate-only, offline, or
live mode. A phase-1 Scenario builder generates the header, Walker shells, and
ground stations from structured fields; traffic, events, and custom topology
files remain in the YAML editor. Each run is stored under
`SATGONETEM_GUI_SAVE_ROOT/.satgonetem/experiments/` with its scenario, manifest,
metrics (`metrics.jsonl`), flows, errors, summary, report, optional connectivity
matrix, and a provenance record. Live runs require GoNetEm containers to be
stopped; the GUI reserves the network operation for the duration so project and
routing controls cannot race the experiment. Concurrent runs are bounded to two,
with one live run.

The run list opens a detail view with a live metrics chart, report text,
scenario YAML, and artifact actions. While a run is active the chart refreshes
from `GET /api/experiments/{id}/metrics?tail=N`; completed runs can be selected
(two to four) and compared by summary values, an overlaid metric series over
simulation time, and a line diff of their scenario documents.

Artifacts are downloadable from the run list. Interactive traffic history remains
browser-local; scenario runs are the server-backed experiment record.

## Usage Link Colors

Enable **Color links by usage** in World View's Links controls to color active
links from green (no usage) through amber to red (at or above capacity). The
page samples `/api/links/usage` every second only while the control is
enabled. Inactive links remain red; unknown capacity or unavailable usage data
is gray. Usage depends on the core interface monitor and may be unavailable
when GoNetEm is stopped or the monitor files are absent.

## Configuration

The server and project storage are configured through environment variables:

| Variable | Default | Purpose |
|----------|---------|---------|
| `SATGONETEM_GUI_HOST` | `127.0.0.1` | Bind address; loopback by default. |
| `SATGONETEM_GUI_PORT` | `8000` | HTTP port. |
| `SATGONETEM_GUI_SAVE_ROOT` | `~/satgonetem-projects` | Only project save paths inside this directory are accepted. |

Set `SATGONETEM_GUI_HOST=0.0.0.0` only on a trusted network. The machine's
hostname and local interface addresses are accepted automatically in that mode;
add any DNS alias or reverse-proxy name to `SATGONETEM_GUI_ALLOWED_HOSTS`. The
form's `Save to` field is optional; when used, its target must stay inside the
configured save root.

## Security

The GUI has no authentication and is intended for trusted local use. It binds
`127.0.0.1` by default, constrains project saves to `SATGONETEM_GUI_SAVE_ROOT`,
and does not expose a public API. Requests with a non-loopback `Host` header and
browser mutations from another origin are rejected. If a deliberate reverse
proxy or non-loopback hostname is used, add it to
`SATGONETEM_GUI_ALLOWED_HOSTS` (comma-separated). Do not bind it to a public
interface without placing it behind an authenticating reverse proxy.

The all-in-one image requires `--privileged` because its inner Docker daemon and
the GoNetEm server create network namespaces, veth pairs, and containers on the
host kernel. Compose publishes the GUI on `127.0.0.1:8000` by default; the
container itself listens on `0.0.0.0:8000` so Docker port publishing works, and
the same `Host`/`Origin` request guards apply.

## Development

To run the application in development mode with auto-reload:

```bash
uvicorn "satgonetem_gui.app:create_app" --factory --reload --host 127.0.0.1 --port 8000
```

Install the development tools and run the Python suite:

```bash
uv sync --locked --extra dev
uv run pytest
uv run ruff check .
uv run ruff format --check tests
```

Install the frontend tooling and run the JS tests:

```bash
npm ci
npm run test:js
```

Run the browser smoke tests (the Playwright web server starts the app itself):

```bash
npx playwright install chromium
npm run test:e2e
```

The default Python suite builds a 10x10 Walker constellation in-process and
does not require Docker or a running GoNetem server. See
[`docs/architecture.md`](docs/architecture.md) for the test strategy, target
module boundaries, and the current coverage baseline.

## License

See the project's `pyproject.toml` for dependency licenses.
