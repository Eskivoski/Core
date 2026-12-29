# Midway board actions

[Board contract](midway-board-protocol.md) · [v.07 source](https://github.com/Eskivoski/Coordination/blob/024a6386866edbbbd1e4e05c6131148c7c313503/Midway%20Dec%2027%20v.07.html) · [E01 entry](https://github.com/Eskivoski/Core/blob/733db032284e7753efb9f0ba5cbb7c9789fd3e9c/interface/web/game.js)

**Local** changes only the view or a draft. **Room** submits an authenticated command or delegates a service request to the shell. **Unavailable** means no such live operation, including obsolete controls and actions awaiting rules. Opening a tool, pointing at a candidate, backing out or reading a forecast is local. Only the listed commit gesture sends an intent. Every room action requires the proper seat, phase and room capabilities. Disable writes on an expired or occupied view, during a warning and throughout replay. Waiting for resume permits pause consent only.

## v.07 shell, chart and intelligence

Source lines 335–572, 581–1215, 4817–5256, 5400–5509, 5890–6666 and 6930–7720.

| Controls and gestures | Class | Handling |
| --- | --- | --- |
| `open-controls`, `pane-controls`, `open-help`, `pane-help`, close reference, `language` | Local | Open, dismiss, restore focus, select language and rerender localized keys. |
| `side` before creation, `reset`, `reset-cancel`, Escape | Local | Select a new seat in the lobby or open and dismiss the new-game confirmation. Preserve the active room. |
| `side` in a room, direct `reset` of state, animation-frame clock, local AI or RNG | Unavailable | Assigned side is fixed. No in-place restart, second simulation or implicit pause. |
| `reset-confirm` | Room | Leave through the shell, then use new-room creation. Keep the prior save. |
| `start` | Room | `ready` toggles this seat's setup lock. Solo starts immediately. PvP starts when both seats are ready. |
| `speed`, `pause` | Room | `speed {speed}` uses advertised choices only. `pause {paused}` supplies the observed boolean. Solo toggles, PvP proposes, retracts one's vote or accepts the other vote. The session toolbar includes `expectedVote` (side or null) to reject stale intentions. Only the other side can send `decline: true`, clearing the vote without changing the clock state. |
| `zoom-in`, `zoom-out`, `zoom-reset`, wheel on chart or stack, `center-map-unit`, `centerUnit`, primary drag, right drag | Local | Anchor zoom, reset, center on unit, pan, measure, clear ruler with Escape. Pointer cancel discards transient work. Use native NM for commands. |
| `tab-units`, `tab-contacts`, `expand-`, `multi`, Shift, `close-selection`, fleet drag/drop | Local | Switch tab, expand a base, select or deselect, reorder the list. Never change launch order by reordering the roster. |
| Map/list click, hover, badge open/close, focus, stack wheel and member pick | Local | Preview and select individual units or sightings. A display stack creates no formation. In targeting mode use only the explicit actions below. |
| `toggle-aircraft-guide`, profile pick, `close-aircraft-card` | Local | Open or close public reference and detail. Preserve the approved v.08 palette independently of layout. |
| `toggle-map-notes`, `place-map-note`, `note-editor`, `note-input`, submit, `note-cancel`, `delete-map-note`, `noteLoss`, `data-note-contact` | Local | Place, edit, save, select, dismiss or delete private notes, including at a loss or a stale naval fix. Do not send through orders or chat. M07-24 owns private persistence. |
| `toggle-report-filters`, `faction`, `notice`, `result`, `loss`, `urgent-locate`, `dismiss-urgent` | Local | Filter the seat event window, focus an allowed location or dismiss the alert. |
| Contact selection, detail, marking, stale and confirmed loss inspection, `detection-alarm` | Local | Toggle inspection and optional sound. Alarm only on a new visible live contact of this seat during continuous play. Do not reannounce on polling, reconnect, replay or tab change. |
| `chat-toggle`, `chat-input`, Escape, history, unread and preview | Local | Open, edit, close and track sequence. |
| `chat-form` submit | Room | `sendChat(text)` for a joined PvP room. |
| `chat-simulate`, automatic sample conversation | Unavailable | Remove the simulated sender in every mode. |

## v.07 orders

Source lines 5257–5399, 5510–5862, 6667–6930, 6954–7167 and 7241–7284. In this table `order(kind, fields)` means `{kind:"order", ids, order:{kind, ...fields}}`. `target` is a visible contact handle unless an own ID or the public Midway objective is specified.

| Controls and gestures | Class | Handling |
| --- | --- | --- |
| Point or drag preview, plot points, `search` aim, `undo`, `back`, first risk warning | Local | Validate bounds, preview paths, search tracks and margins, remove the last point or abandon the draft. Changing a route invalidates the risk confirmation. |
| Setup ship drop | Room | `deploy {id,pos}` for a movable own ship inside its sector. |
| `bearing`, `heading`, opening Catalina drop | Room | `patrolSetup {id,field,pos}`. Drag sets bearing. A point can set bearing or heading. |
| `route`, `confirm`, repeat after risk warning, `stop` on ships | Room | `course {ids,route}` for selected ships. Stop sends an empty route and clears tracking. |
| `route` on scouts, `confirm` | Room | `order(search,{route})`, including the setup order for the delayed Tone scout. No launch or fan split in the browser. |
| Ordinary flight `route`, `confirm` | Room | `order(route,{route})` for the intended selection. Check the returned subset. |
| `kateTorpedo`, `kateBombs`, `back` | Local | Select the pending load or return to route editing. |
| `kateConfirm` | Room | `order(route,{route,payload})` with `torpedo` or `bombs` when missions are supported. |
| `flightLevel:`, `flightSpeed:`, `flightSpeed:maximum`, `flightSpeed:cruise` | Room | `flightProfile {ids,level}` or `flightProfile {ids,maxSpeed}`. Exactly one property, level 0–2 or boolean. |
| `patrol`, `return` | Room | `order(patrol)` at home or `order(return)` for selected flights. |
| `intercept`, `scout:` | Room | `order(intercept,{target})` on an observed air contact. |
| `keepOrders` | Local | Suppress that scout suggestion for the group and sighting. |
| `follow`, `shadow` | Room | Scout `order(follow,{target})` or cruiser `shadow {id,target}` on a live naval sighting. |
| `escort`, `transfer` | Room | `order(escort,{target})` names an own flight. `order(transfer,{target})` names an eligible own destination base. |
| `attack`, `attackRoute` | Room | `order(attack,{target})`, optionally with a nonempty approach `route` when missions are supported. Include selected fighters for attached escort. Japan can target `midway`. |
| `retarget` | Room | `{kind:"order", id, ids, order:{kind:"retarget",target}}`. The own member `id` identifies the wave. |
| `returnWave`, `cancel` | Room | `returnWave {wave}` recalls the wave. `cancel {ids}` cancels eligible pending orders. Neither resolves a coordinated plan. |
| `coordAttack`, `coordPoint`, `coordTarget`, `coordPlan`, per-group launch edits, `meetAt`, `deadline`, `locate` | Local | Select eligible flights across bases. Mark the meeting point, add or undo onward waypoints and choose the objective. Review the automatic or edited schedule. Center any committed rendezvous. Editing never pauses a room. |
| `coordConfirm`, `proceed`, `wait`, coordinated `cancel` | Room | Only with coordination support. Send one `coordinate` or `coordDecision` command as described below. |

The [M07-12](https://github.com/Eskivoski/Coordination/issues/14) protocol and [M07-21](https://github.com/Eskivoski/Coordination/issues/23) editor are confined to the isolated 6/5 candidate. E01 and older rooms have no coordination support.

The private editor uses the room's game time and shows seconds. Automatic fields track each new forecast. Edits remain fixed until recalculated. Losing the contact, changing members or changing the room revision invalidates the draft. A rejected confirmation consumes one revision. If its receipt is the only change and the draft remains eligible, review the refreshed forecast and confirm again. There is no automatic resubmission with new times.

PvP requires an explicit timeout choice. A missing decision cannot vote to pause the room. A closed tab can reach the timeout while the server still considers the seat present. The normal session policy still interrupts play after loss of presence. Once both seats consent to resume, the same private deadline applies in game minutes.

- Draft with `board.preview({kind:"coordinate",ids,point,route,target,launches,meetAt,deadline})`. Choose distinct own groups from two or more physical bases and at least one attacker. The meeting point precedes up to 31 onward points. Use a live naval handle or Japan's fixed `midway` objective. In a preview, the optional `launches` object maps IDs to edited minutes. Omit unset times. The result gives `first`, `meetAt`, `deadline`, `valid` and `rows` in selection order with `id`, `launchAt`, `arrival`, recovery `margin` in equivalent NM and `reason`. Check for null, invalid rows and nonfinite numbers.
- Confirm with `coordinate {ids,point,route,target,launches,meetAt,deadline,fallback}`. Supply every launch minute in an array aligned with `ids`. Times use 0.25-minute increments. PvP requires `fallback` of `proceed` or `cancel`. The server recomputes all timings and margins on receipt. Refresh the draft after rejection. A queued group can be cancelled individually before launch. The plan retains the missing member until resolution.
- Read only the seat's `coordinated` plans. Each includes its ID and wave, members, route, target handle, point, meeting, deadline, present IDs, `awaiting`, `canProceed`, `canWait` and the PvP fallback where applicable. Read planned departures from each member's order. Send `coordDecision {plan,deadline,decision}` with that ID and observed deadline. A complete wave releases on assembly within 1.5 NM, even before the appointment. Cancellation is available throughout assembly. Incomplete solo waves hold at the deadline until resolved. A wait adds five minutes from decision time. PvP accepts decisions from meeting until timeout and adds five minutes to the existing deadline on wait. The room clock keeps running. Retrying retains the command ID. A new command with an obsolete deadline cannot repeat a wait.

## v.07 persistence and review

Source lines 7285–7598. M07-23 and M07-24 own the service bindings.

| Controls and gestures | Class | Handling |
| --- | --- | --- |
| `save-game`, `save-final-game`, `load-game` | Room | [Checkpoint](midway-v07-persistence.md) the server room and private chart. Show the receipt time. Load opens the authorized saved-room picker with explicit switching. |
| `save-file`, prototype local restore, `importReplay` and `importButton` in the live room | Unavailable | No standalone JSON writes or all-side import into a live session. |
| `open-review`, `import-replay`, `replay-file`, `replay-last`, `close-review` | Local | Open the separate file reader from the lobby, setup or results. Inspect a validated recording, jump to the last frame or return to the result. |
| `replay-toggle` first open, final inspection | Room | Shell fetches authorized finished history through `loadReplay()`. Never request the other seat's live state. |
| `replay-toggle` close/reopen cached history, `replay-view`, `replay-speed`, `replay-play`, `replay-position`, `export-replay` | Local | Inspect permitted perspectives, play, pause, seek and export only the authorized completed history. Clear live targeting. Keep review time separate. |

## E01 compatibility and retirement

The following dispositions cover the E01-specific commands, alternate editors and service controls. Preserve the server paths for eligible rooms. M07-20 owns order entry through v.07 selection and action rows. M07-27 removes replaced presentation after checking shared consumers. The classification describes the replacement board, leaving today's E01 mount available until cutover.

| E01 control or action | Class | Disposition and v.07 entry point |
| --- | --- | --- |
| `restore-deployment` | Room | Keep `restoreDeployment` on the setup row before readiness. Reset only this side's deployment and patrol configuration. |
| `organization`, `organization-action`, `organization-target`, `organization-count`, `organization-form`, `organization-edit`, `organization-cancel` | Local | Replace modal with an inline review on the selected ready carrier fighter. Use only `organization.units` offers, targets and assignments. Refresh after any revision. |
| `organization-submit`, `split`, `reorganize`, `merge`, `reassign` | Room | Keep `organization {action,from,...}`. Split uses `count`, move between parts uses `to,count`, merge uses `to`, reassignment uses `assignmentId` in play. Display returned parts and stable IDs. Do not infer reassignment from transfer. |
| `navalCreate`, `navalJoin`, `navalCourse` | Room | Keep `taskForce {action,ids?,number?,route}` in the selected ships row when grouping is enabled. Create from two or more free ships, join free ships to one numbered force, or give that force a course. Plot the meeting first. Individual `course` can detach ships. |
| `navalWithdrawal`, `navalWithdrawAuto` | Room | Keep force row `taskForce` action `withdraw` with `number` and optional plotted route. Omit route for automatic return. |
| `navalDissolve`, `navalKeepCourse`, `navalStopShips` | Room | Keep force row `taskForce` action `dissolve` with `number` and `stop` false or true. |
| `flagship` | Room | Preserve the existing server-only `taskForce` action with `number` and member `flagshipId` or null. E01 has no setter button. Retain the representative in the force detail. No new selector required. |
| `launchPriority` | Room | Keep `launchPriority {id}` in the single eligible queued carrier flight's row in play with mission rules. The server arbitrates deck priority. |
| Manual wave rendezvous and `requireStrike` | Room | Keep multi-flight `order(route,{route,requiresStrike?})`. The first point is the meeting. Toggle the optional attacker requirement locally and send only true when selected and supported. Show `routeEstimate.confirmedRendezvousAt`, remaining ETA and `airWaveRoutes`. The server schedules the appointment. No coordinated strike deadline. |
| `withdrawalRoute` | Room | Keep the wave return row's plotted variant `returnWave {wave,route}` for eligible non-engaged members. Let the server decide the fallback and formation. |
| `plotAttack`, `approach`, `bombs`, `torpedo`, `flightLevel-`, `flightCruise`, `flightMaximum`, `live-speed` | Room | Keep the commands in the v.07 attack route, Kate confirmation, flight level/power and speed controls above. Retire target-first and immediate payload editors. |
| `waypoint-coordinates`, `patrol-coordinates`, `chart-point`, `chart-point-form`, `chart-point-submit`, `chart-point-cancel` | Local | Keep keyboard point entry in the relevant plot or patrol row. Retire the separate dialog. A committed patrol edit still uses `patrolSetup`. Other points enter the draft. |
| `map-center`, `stack-picker`, `stack-close`, `toggle-selection`, keyboard pan, clear measurement | Local | Map to centering, badge lists, selection close, accessible chart movement and ruler dismissal. Preserve keyboard access, remove old picker, hover panels and panel toggle. |
| `midway` replay marker | Local | Keep Japan's fixed island selection in the v.07 contact detail. Inspect only the replay frame's permitted assessment. |
| `map-contrast`, `historical-inset`, `historical-inset-open`, `historical-inset-source`, `chart-measure`, `chart-measure-clear`, disabled directional buttons | Unavailable | Retire old contrast, inset, auxiliary dialog, dedicated clear bar, zoom fraction, compact icons, placeholder deadline, lighting, old stack decoration and contact percentages. Use the v.07 ruler, camera and symbols with approved colors. |
| `account-login`, `account-email`, `account-code`, `account-submit`, `account-logout`, `pilot-login`, `pilot-reference` | Room | Retain verified access, sign-out and eligible pilot access in the shell. Never send credentials to the renderer. |
| `account-reset`, `home-link`, `game-mode`, `copy-invite`, `invite-url`, `share-games`, `view-control-games` | Local | Retain form reset, navigation, mode choice and authorized copy/share navigation in the shell. The installed Website owns My Games. |
| `new-room`, invitation entry, resume, migration, link issuance, host deletion | Room | Retain existing shell and Website access, confirmation and account policies. No delete, billing or invitation command in the board. |
| `view-control`, `view-control-transfer`, `switch-games`, `switch-room`, `switch-confirm`, `play-session-warning`, `play-session-renew`, `play-session-leave` | Room | Keep list, control acquisition/transfer/release, confirmed switching, warning, renewal and exit in the shell. Preserve lease and epoch checks. |
| `switch-cancel`, cancel control prompts, dismiss nonbinding notices | Local | Keep cancellation and focus recovery in the shell. A blocking lease warning still requires renewal or exit. |
