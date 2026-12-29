# Midway board and room contract

[M07-03](https://github.com/Eskivoski/Coordination/issues/5) · [Action map](midway-board-actions.md) · [Service access](../server/README.md) · [Reproduction](../tests/midway-board-protocol.test.cjs)

This is the boundary for the replacement presentation. E01 remains the default. The [local session host](../interface/web/v07/session.js) uses the M07-16 shell for isolated testing. The interface below describes the current room rules, including recovered rooms. The v.07 HTML and the approved v.08 colors do not select a rules revision.

## Connect once per seat

The room shell owns `createMidwayRoomTransport` in [room-transport.js](../interface/web/room-transport.js), account access, control transfers, invitations, session warnings, switching and authorized history. Keep its existing request and lifecycle callbacks. Supply `preview: Midway.previewBoard` from the public, room-matched preview library and a `view.boardSnapshot(model, change)` callback. The presentation receives only that callback's values and `transport.board`. For example, an editor can use the following flow.

```js
// Keep the snapshot that opened the editor. A tick alone does not invalidate it.
const draft = { kind: "course", ids: [ship.id], route: points }
const plan = board.preview(draft)
// Show the projected paths and recovery risks. After player confirmation:
const receipt = await board.command(openedWith, draft)
if (receipt.status === "conflict") discardDraft()
```

`projectMidwayBoard(snapshot)` is the same pure adapter for read-only fixtures. It needs no DOM, timers, storage, RNG, preview library or server simulation. Every model is a detached copy. Paint only from the last delivered model. Replace the whole model on every callback, including on an equal version since presence and lease status can change. `change` carries `firstView`, `changed`, `newEpoch`, `phaseChanged` and `enteredWait`. Clear selection, draft targets, pending confirmations and alarm baselines on a new epoch. Destroy the model and private overlays on loss of authority. Never switch seats inside the same transport.

## Input and projection

The server [snapshot and action handlers](../server/server.cjs) remain the authority. All endpoints are relative to the selected scenario base. The shell reads `GET /api/partida/{roomId}/estado?scenarioId=midway-1942`. Poll intervals are 500 ms when connected and 1600 ms on failure. Requests have a 5 s timeout except keepalive releases. The server verifies the authenticated seat on each request. URL, seat and body fields do not grant access. Keep the existing session cookies, account view and control headers in the shell.

| Model | Source and invariant |
| --- | --- |
| `roomId`, `scenario`, `definition`, `saveVersion`, `historyVersion` | Select assets, previews and [saved rules](midway-room-versions.md) from this exact room. A bound response must match ID, scenario ID/version/ruleset/rulesVersion, definition schema and digest, and both format versions. Reject changed identity or human side. |
| `side`, `phase`, `mode`, `ready`, `joined`, `rivalConnected`, `rivalLeft`, `waitingForResume` | `game.human` is the authenticated seat. Setup, play and end retain the same perspective. Readiness is public for both sides. A disconnected PvP room can require fresh consent. |
| `clock` | `time` is the server's elapsed game minutes since 04:30. Read `limitMinutes`, `scale`, `speed`, selectable `speeds`, `paused`, `pauseVote` and `pauseReason`. In 4/3 the step is 0.25 game minute. A full uninterrupted game takes `limitMinutes / (scale * speed)` real minutes, 140 at 1× or 120 in demo. A PvP room exposes no live speed choices. Never tick locally. Lease timestamps are separate wall time. |
| `map`, `zone` | Native NM dimensions and own deployment sector from the loaded definition. Old rooms retain their extent. Use the room configuration for public static content and colors. Never infer units, geometry or performance from a UI version. |
| `bases`, `flights` | Own IDs and state, positions, paths, current orders, counts, elements, service, deck and profile information as supported. Japan also receives the fixed Midway island with an empty route and a public intact/destroyed flag in `hp`. Its observed damage and runway status are in `midwayIntel`. No US installation data enters this landmark. Preserve projected counter colors and stable IDs. |
| `airWaveRoutes`, `organization`, `operationalGroups`, `taskForces` | Own visible routes, eligible organization choices, operational membership and force views. Optional sections follow room support. A missing force list can mean no force has been created. `capabilities` advertises `flightProfile`, `missions`, `organization`, `taskForce` and `coordination`. Eligibility still depends on seat, selection, phase and the command handler. |
| `coordinated` | Own plans, assembly status and available decisions only when `capabilities.coordination` is enabled. See the [private commands](midway-board-actions.md). |
| `contacts` | Only entries selected by the server's `visibleContacts` from `game.intel[side]`. Each ID is an opaque `c-` plus 32 hex characters, derived for a room and observer. Air-group handles have a separate input namespace. Target the sighting handle, never its group, label, roster ID, list index or opposing seat's handle. Public Midway is the explicit fixed objective. |
| `events`, `results` | Newest first, at most 50 entries from `game.events[side]`. Each has `time`, `key`, `args` and optional own `unit`, `element` or `position`. Localize by key. Replace the window, since identical events may occur in one tick. Scores and winner are available only at end. |
| `chat` | Shared PvP window of `seq`, `side`, `at` and plain `text`. Escape all user text. The shell tracks the last delivered sequence across reconnects. Exclude retry IDs from the model. |

The wire still retains the seat's older observations for 4/3 mission prerequisites. They are not new map detections. The server selects live and remembered contacts using the loaded family's lifetime. Sunk and eliminated entries are loss records. A stale fix never discloses a current position. Only displayed observations may supply labels, class, number, bearing, motion or assessments. Own order targets, ship tracking, element targets and visible opponents use the same mapping. Unknown opponent links are omitted or null. A new live detection can trigger one local alert after the first snapshot. Never infer it from the other seat's traffic, version deltas or the replay.

The wire also carries shell-only `playSession`, host invitation fields where applicable, command receipts and terminal `replayLosses`. The board does not receive those fields, raw intelligence stores, RNG, AI state, audit, engagement graphs or history. After end the shell may fetch a separate identity-checked `GET repeticion` for authorized final inspection and replay. It contains both perspectives, reports and audit. Never merge those frames into live state. Before end the endpoint returns 403.

The local v.07 shell also receives its own optional `privateChart` and `chartRevision`. It restores the chart on entry or epoch change, independently of the simulated game. See [checkpoints and review](midway-v07-persistence.md) for the write boundary, replay interchange and rejection rules.

## Submit and recover

`board.command(model, cmd)` takes the draft's epoch and seat revision. It uses `POST orden` with `{ roomId, scenarioId, side, epoch, revision, id, cmd }`. One outstanding order per transport. Points are finite in-map `{x,y}` in NM. Routes have at most 32 points. Selections have at most 100 IDs. The server resolves contacts, validates ownership, filters selections and applies room rules. The [action map](midway-board-actions.md) specifies each command.

* `epoch` is an opaque seat generation. Restart, renewed lease or a change of controlling view can replace it. A new epoch accepts a lower `version`. Retire the prior epoch so delayed replies cannot restore it. Within the epoch ignore a lower `version`. Room ticks, votes, messages and private organization receipts can change version independently of the current player's `revision`.
* `revision` is the seat's command cursor. Use the authoritative snapshot even for 409 and 422. A processed rejection can consume a revision. A stale request with a fresh ID gets 409 without applying the command. Do not silently rebase or generate a new ID on conflict.
* `id` is a fresh UUID per intent. Retry a failed transport once with exactly the original ID, revision, epoch and cloned command. An HTTP error is a response. Ordinary receipts retain the latest 32 entries per seat, including rejections. An ordinary duplicate matches by ID, so never reuse an ID for an edited intent. In installed rooms an old epoch is checked before ordinary receipt lookup. In the pilot an old duplicate can return an existing receipt without another effect.
* Organization and task forces use a separate durable seat receipt keyed by ID and a digest over the original epoch, revision and command fields. An identical retry can recover the receipt across restart. A changed request using that ID conflicts. Never assume an unlimited retry window for ordinary orders.
* `board.sendChat(text)` uses the independent `POST chat` channel. The server trims, limits to 240 characters, rejects control characters, rate limits at 750 ms per sender and deduplicates by side and ID in the retained 80-message window. Chat does not advance seat revision. The shell controls sending, sent and failed callbacks. Chat is hidden while waiting for resume.

| Command status | Handling |
| --- | --- |
| `accepted` | 200. The receipt includes the request ID. For group operations use `accepted` as the authoritative subset of IDs including wave effects. Scalar actions can omit it. Read resulting state only from the snapshot callback. |
| `rejected` | The server denied the intent, including a 422 rule or session refusal. Keep the authoritative selection and show feedback. |
| `conflict` | Stale draft, HTTP 409 or a late acknowledgement from a retired epoch. Reinspect the latest snapshot before another explicit confirmation. |
| `blocked`, `unavailable` | No POST. The transport is occupied, offline, closing, in a warning or waiting for resume except pause, or the action is outside the room contract. |
| `unknown` | No reliable response after retry. The command may have committed. Reconnect and inspect state. Never issue an automatic compensating order. |

## Previews

`board.preview(draft)` delegates to [previewBoard](../engine/modules/aeronaval/midway-engine.js) on the last server-filtered game. All outputs are detached. Unavailable previews return null. Drafts never advance time, sample randomness, submit orders or change the seat. The room always recomputes eligibility and outcomes.

| Draft | Result |
| --- | --- |
| `{kind:"course",ids,route}` | Proposed per-ship courses and recovery risk list. Empty route previews stop. |
| `{kind:"patrolSetup",id,field,pos}` | Projected opening patrol position, heading, aim and fuel on a private scratch copy. |
| `{kind:"coordinate",ids,point,route,target,launches?,meetAt?,deadline?}` | First common minute, appointment, deadline and per-member launch, arrival, recovery margin and reason. Submit only a valid complete set of times. |
| `{kind:"order",id,order}` | Individual search tracks or existing flight estimate with ETA, fuel and recovery where supported. Pass one own ID per forecast. Omit `order` for the committed order, using server `routeEstimate` for a formation appointment. Missing estimates, nonfinite values and JSON null margins cannot authorize an order. |

The service strips server simulation blocks before serving the public engine. Load the room-matched configuration, flight operations and preview code outside the renderer. The read-only path requires none of them. New fuel, deck, search and coordinated forecasts belong to M07-09 through M07-12.

## Verification

With Node 24 and `LIBRARY_DIR` pointing to Library `b1618f396c816f38541f3b52775fe88450ce735e`, run `node --test tests/midway-board-protocol.test.cjs`. The test uses disposable authenticated rooms, real HTTP, the public preview scripts and an isolated read-only SVG/text consumer. It advances a stopped fixture's server simulation with seed 1642 using the existing recovery and capture functions. It also delays one acknowledgement across a synthetic epoch change. For browser reconnect coverage set `CHROME_BIN` and `NODE_PATH` for Playwright and run `node --test tests/midway-room-transport.test.cjs`.
