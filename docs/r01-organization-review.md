# Reviewing Midway aircraft strength

Open **Organize unit** for an eligible flight in a local T06H Midway room.
Choose an operation and select **Review order**. For splits, redistribution,
and reunions, the table compares the current and projected aircraft counts
for the affected parts. The counter faces identify the current parts. A
new part receives its identity and numbering from Core after confirmation.
A reunion removes the source and keeps the receiving instance.

The unit total uses current aircraft counts for the selected deployment
entry in the player's view. Other parts of that entry contribute to the
total even when they are unavailable for the operation. Separate deployment
entries with the same designation have separate totals. Earlier losses are
already reflected in the current counts.

A base reassignment review shows the historical origin, effective base,
and requested destination. The counter follows the effective assignment
from Core. An accepted request can remain pending while the aircraft move.

The review receives keyboard focus. Use **Edit** to return to the fields,
or **Close order** or Escape to cancel. The existing B08 review is invalidated
when its command or relevant view changes, including changes to the strength
of other parts. A clock tick that leaves the relevant data intact keeps
the review open. Replay remains read-only.

## Verification

Use Node 24, Playwright, Chrome via `CHROME_BIN`, and the current Library
with the Midway chart via `LIBRARY_DIR`. Make axe-core available if setting
`B08_OUTPUT` to an external directory for screenshots and accessibility
results.

```sh
node --test tests/b08-browser.cjs tests/b08-pilot.cjs tests/t06h-midway-organization.test.cjs
git diff --check
```

The pilot runs on loopback with disposable accounts and saves. The browser
exercises the four operations against Core, checks two independent VF-3
entries, and compares projected and accepted counts with up to three
parts. It also checks read-only review and cancellation, rejected
revisions, a lost response followed by the same request, assignment after
landing, and closeout from replay. The browser contract test covers all
five locales, keyboard and emulated touch, and an updated view with aircraft
losses. It uses scripted room updates for precise control of timing and
state. See [B08](b08-midway-organization.md) for the pilot and replay setup.
