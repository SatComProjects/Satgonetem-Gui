# 0017 — Multi-source, multi-destination traffic generation

Status: accepted

## Context

The Traffic Generator builds one flow at a time from a single Source and a
single Destination. The iperf3 form also exposes a manual Port (default 5201),
but the pinned SatGoNetem `Iperf3Flow` reserves a unique server port per flow
from its process-wide allocator and overrides the configured port at execution
time. The manual field therefore has no effect, and repeating a flow for every
endpoint pair is tedious.

This change makes endpoint selection multi-valued and expands it into the
ordered Cartesian product of the selected sources and destinations. The
existing queue remains the unit of orchestration: one queue item per generated
pair, independently startable, pollable, cancellable, cloneable, and
replayable. No backend batch endpoint is introduced because each queue item
already maps to one existing per-flow API request and job.

## Requirements

- Replace the single Source and Destination selects with accessible native
  multi-select controls. Keep the visible labels "Sources" and "Destinations",
  add a hint that multiple values are selected with Ctrl/Cmd-click, and show a
  live pair count (`sources × destinations = flows`).
- Generate the full ordered Cartesian product of the selected sources and
  destinations for both **Add to Queue** and **Run Now**. Self-pairs
  (`src === dst`) are included, and overlapping sets produce both directions
  (`A→B` and `B→A`).
- One queue item per ordered pair, with a distinct stable queue ID, an
  independent payload copy, the same tool parameters and delay, and a label
  naming the pair.
- Remove the iperf3 **Port** input and omit `port` from GUI-built iperf3
  payloads. The API default remains for compatibility, and the core allocator
  reserves the actual port when each flow starts. Show a note that ports are
  assigned automatically per flow. Keep the hping3 Destination Port because it
  is a packet parameter, not a listener port; keep ping unchanged.
- Require at least one source and one destination. Cap one generation action at
  100 pairs, matching the traffic job registry capacity. Empty or over-cap
  actions show a visible message and mutate nothing.
- **Swap** exchanges the selected source set with the selected destination set.
- Presets store `sources` and `destinations` arrays. Bump the preset envelope to
  version 2 and migrate stored version 1 presets by mapping `src`/`dst` to
  single-element arrays. Normalize by trimming, dropping empty values, removing
  duplicates, and requiring at least one of each.
- Applying a preset selects the available intersection and names missing
  endpoints. Reloading traffic nodes (including the satellite-endpoint toggle)
  preserves selections whose names still exist and otherwise restores the
  first-source / second-destination defaults.
- Run Now enqueues every generated pair and starts each item 0.1 seconds apart.
  The message reports progress and the final started count, and per-item
  failures stay visible on the queue item. Start All uses the same stagger.
- Because 0 Mbps is unlimited for iperf3 UDP, block multi-flow UDP runs with 0
  bandwidth and explain that a finite rate is required to keep the control
  connection alive.
- Bump cache-busting versions for changed static assets and keep the static
  asset contract tests in sync.

## Acceptance criteria

- Two sources and two destinations produce exactly four queue items with the
  correct `src`/`dst`, identical parameters, unique IDs, and pair labels.
- Run Now with the same selection issues four start requests and reports the
  started count.
- The rendered iperf3 form has no `#tg-port` control, shows the automatic-port
  note, and the built payload has no `port` key.
- hping3 still sends the chosen `dport`; ping payloads are unchanged.
- No source or no destination blocks the action with a visible message.
- More than 100 pairs blocks the action with a visible message and creates no
  items.
- Swap exchanges multi-selections; applying a preset restores them; a preset
  referencing a removed node applies the remaining endpoints and names the
  missing ones.
- A legacy version 1 preset with `src`/`dst` loads, upgrades to arrays, and
  applies after a reload.
- Toggling satellite endpoints preserves still-valid selections.
- Removing, clearing, or cancelling one generated queue item does not affect
  the others.

## Edge cases and error paths

- No traffic nodes: controls are empty and the action explains that endpoints
  are unavailable.
- One node: both sets default to that node and the self-pair is allowed.
- Duplicate selections cannot occur in native multi-selects; preset
  normalization still deduplicates defensively.
- 100 pairs are allowed; 101 are rejected before any queue mutation.
- Add to Queue never starts jobs. Run Now with no pairs does nothing.
- Queue items persisted before this change (scalar `src`/`dst`, optional
  `port`) keep working unchanged.
- iperf3 port-pool exhaustion surfaces as that job's error; the GUI never
  pre-assigns or reuses a manual port.
- A partially failed Run Now leaves started items running and failed items in
  `error` status; the message distinguishes partial success.
- Preset storage write/quota failure keeps the in-memory preset and shows the
  existing storage message.

## Non-goals

- A backend batch or matrix start endpoint; the per-flow API and queue remain.
- Removing `port` from the `Iperf3Request` schema or changing the traffic API.
- Auto-assigning hping3 destination ports.
- Per-pair parameter overrides, triangular-only generation, or excluding
  self-pairs.
- Server-side endpoint or preset persistence, scheduling, or a new concurrency
  throttle.
- Reworking the throughput Matrix page.

## Validation

- Vitest: pair expansion order, self-pairs, overlapping sets, the 100-pair cap,
  iperf3 payloads without a port, preserved hping3 `dport`, preset array
  normalization, version 1 migration, upsert, and missing endpoints.
- Playwright with mocked traffic nodes and start endpoints: multi-select to
  four queue items, Run Now request count, swap, preset save/apply/reload,
  legacy migration, automatic-port note, empty-selection message, and over-cap
  message.
- pytest: static asset version assertions and page contract; the full suite
  with the 85% coverage gate; Ruff check and format.
- `npm run test:js`, `npm run test:e2e`, and a wheel build because templates and
  static assets change. `uv lock --check` only if dependencies change (none
  expected).
- Real-container traffic remains manual and opt-in; no Docker is required for
  the default suite.

## Decisions and open questions

- Frontend expansion over a backend batch API: the queue already owns job
  lifecycle, retries, cancellation, persistence, history, and replay; a batch
  job would duplicate that model.
- Automatic ports come from SatGoNetem's existing per-flow allocator. The GUI
  stops exposing an ineffective manual value rather than inventing client-side
  port numbers that could collide across tabs or sessions.
- hping3 `dport` stays user-controlled because hping3 sends probes to an
  arbitrary target port and does not bind a listener.
- The 100-pair cap is a guardrail aligned with `JobRegistry(max_jobs=100)`, not
  a concurrency limiter.
- The multi-select interaction follows the existing throughput Matrix page.
