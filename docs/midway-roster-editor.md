# Midway roster panel

`scripts/scenario-editor/midway.js` is a classic, offline script. It registers
`window.EskivoskiEditorPanels.midway({root, model, onChange})` and returns a
`reset()` method. The host sets `data-panel="midway"` on the root, supplies
the read-only E11 model and loads `midway.css`. The host is responsible for
building and validating the model and for combining this panel with the
objectives panel. This panel does not load Library or apply a proposal.

Search by name, designation, affiliation, side, base or ID. Each card identifies
the catalog type and deployed group separately and shows its original full and,
where present, demo quantities. Demo totals exclude groups without a demo
entry. Totals include filtered groups and use exact integer arithmetic; a total
is unavailable when one of its contributing inputs is invalid. The panel
retains edits and errors while filtering. Reset group restores that group's
original quantities; the host's reset restores all quantities and preserves the
current search.

Inputs accept positive safe integers in canonical decimal notation. Demo may
exceed the full quantity. On mounting, editing or reset, the panel synchronously
emits `{valid, changes, errors, summary}`. An invalid panel or one without
changes emits an empty `changes` object. Otherwise `changes.groups` contains
only modified groups in source order, with `id`, `count` and the existing
`demoCount` where applicable. Errors and summaries are plain English text.
The host must still validate the complete proposal against the source revision.

## Verification

With Node 24, Chrome, Playwright and axe-core available, set `E12_LIBRARY_DIR`
to the reviewed Library, `CHROME_BIN` to Chrome, and `NODE_PATH` to the
dependency directories. Run `node --test tests/e12-midway-editor.test.cjs`.
Without Library or Chrome the browser test is skipped. `E12_OUTPUT` may name an
existing private directory outside the checkout: the test writes an offline
test container and screenshots there. The container uses Library data only for
this independent demonstration; the production host builds its own validated
model. The test checks the reviewed definition digest, both VF-3 instances,
demo exceptions, simultaneous edits, invalid hidden fields, bounds, totals,
reset, keyboard, emulated touch, narrow layouts, accessibility and network
requests. It does not establish integration with the E11 host or E15 validator,
screen-reader speech, or physical touch behavior.
