# 0018 — Restore a link after bringing it down in World View

Status: accepted

## Context

The World View link inspector has a Delete action that brings both endpoint
interfaces down through `POST /api/links/down`. The core already supports the
inverse (`set_link_state(link, True)`), but the GUI exposes no way to undo the
action: the button stays Delete and a downed link can only be recovered by
reloading or restarting the project. The queue and history are unaffected.

## Requirements

- Add a restore capability to the backend: `POST /api/links/up` accepts the
  same `src`/`dst` request as `/down`, requires the same loaded-project,
  running-GoNetEm, and valid-link preconditions, and returns the common link
  state envelope with `is_active: true`.
- Implement `set_link_up` behind the existing `NetworkController` protocol and
  adapter, sharing the link lookup and state mutation with `set_link_down`.
  Do not change the existing `/down` response or behavior.
- Add `RoutingService.bring_link_up` with the same error mapping as
  `bring_link_down` (400 for invalid names, 404 for unknown links, 409 for
  stopped containers, 500 for backend failures).
- In the World View link inspector, render the primary action from the link
  state: an active link shows **Delete** (danger); a down link shows
  **Restore** (secondary). Clicking either posts the matching endpoint.
- After a successful action, update the inspector's State field
  (Active/Down), toggle the button label/style, re-enable it, and refresh the
  world links. After a failure, keep the previous state and show the error.
- Use a pure state helper for the action label/next state so the DOM wiring
  stays thin and the behavior is unit-testable.
- Bump cache-busting versions for changed World View assets.

## Acceptance criteria

- `POST /api/links/up` with a downed, geometrically active link calls
  `set_link_state(link, True)` and returns `is_active: true` with a message
  containing "brought up". A geometrically inactive link returns `is_active:
  false` after the admin state is pinned up.
- `/down` still calls `set_link_state(link, False)` and returns the existing
  message/shape.
- Both endpoints return the common 404 envelope without a loaded project and
  409 while containers are stopped.
- Selecting an active link shows Delete; selecting a down link shows Restore.
- Deleting an active link changes the button to Restore without reselecting;
  restoring changes it back to Delete.
- The State field tracks the action result.
- A failed request leaves the original button state and shows the error.

## Edge cases and error paths

- Link selected in reverse endpoint order still resolves.
- Unknown links are 404; identical or empty endpoint names are 400.
- A naturally inactive link reads as Down and offers Restore; restoring it
  pins `admin_up` but the satcom-derived state may keep it down.
- Repeated Delete/Restore actions are idempotent at the core state level.
- The project generation changing mid-action uses the existing mutation
  wrapper and error path.
- No WebGL: the inspector is not created and the page falls back as today.

## Non-goals

- A general link-state history or undo stack.
- Automatically restoring links after project reload or container restart.
- Changing the global addressing/routing workflow.
- A `admin_up` field in the link list response; the inspector derives the
  action from `is_active`.

## Validation

- pytest: adapter up/down calls and result shape, service preconditions and
  error mapping, API no-project envelopes, existing down tests unchanged.
- Vitest: pure link-action helper for active/down/missing states.
- Manual browser check with real containers: delete a link, confirm the button
  becomes Restore, restore it, and confirm the world link and State update.
  The Cesium interaction itself is not automated; the page has no reliable
  headless WebGL path.
- Ruff, full pytest, Vitest, and the relevant static asset checks.
