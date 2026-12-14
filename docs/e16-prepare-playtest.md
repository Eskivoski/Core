# E16 · Prepare and playtest a private scenario

Use Node 24, a trusted Core checkout and a local Library containing
`midway-1942` and `battle-of-britain-1940`. Keep your working files outside
the Core, Library and Website trees. Choose a private work directory with
an existing parent.

## Edit and prepare

1. Generate a standalone editor for one scenario and open the HTML directly
   in your browser. Use the duration editor for a v1 proposal. On a Core
   revision with E11–E15, use the scenario editor for a v2 proposal that
   can include composition and objectives. [Duration editor](scenario-duration-editor.md)
2. Change the scenario, download the proposal and save it outside Library.
   Keep the same Library revision when you prepare the draft. The proposal's
   base fingerprint binds it to the definition you edited.
3. Give the preparation command a new output folder under your private work
   directory. Use quotes around paths with spaces.

```powershell
# Set $library and $work to existing directories.
$editor = Join-Path $work "Midway duration.html"
node scripts/scenario-duration-editor.cjs "$library" midway-1942 "$editor"
# Open the editor, make a change, and save the download at $proposal.
$proposal = Join-Path $work "midway-1942-duration.json"
$trial = Join-Path $work "Midway trial 1"
node scripts/prepare-playtest.cjs "$library" "$proposal" "$trial"
```

For Battle of Britain, use `battle-of-britain-1940` and its matching
download. For composition, replace the editor command in step 1 with
`node scripts/scenario-editor.cjs LIBRARY_DIR SCENARIO_ID OUTPUT.html`.
The preparation command passes either proposal version to the design-copy
tool for validation and application. [Design copy](create-design-copy.md)

## Review the prepared files

- `Library/` contains the draft and the other historical scenario. Both
  keep their scenario ID, public version, ruleset and rules version.
- `comparison.json` contains the full structured report for the edited
  scenario, including changes to instances and the Core definition of each
  revision. Review the changes, including any unclassified paths.
  [Comparison format](compare-scenarios.md)
- `preview.html` shows the revised opening composition for both sides.
  Open this file directly in the browser. Keep it private.
  [Designer preview](preview-scenario.md)
- `receipt.json` is written last. Its `changed.before`, `changed.after`
  and `unchanged` entries record scenario identity and Core's effective
  definition SHA-256. The receipt also records the proposal version and
  byte SHA-256, plus the byte SHA-256 of both reports. It contains no local
  paths or test account data.

Before writing the receipt, E16 validates both families in the source and
copy. It checks the source definition against the proposal, the edited
definition against the comparison and preview, and the other family's
identity and fingerprint across both Libraries. Keep the inputs and files
stable while the command runs. A handled failure can leave an incomplete
folder without a receipt. Inspect it and choose a fresh name for the retry.
An interrupted run can also leave temporary files.

To make another edit, generate the editor against the verified trial's
`Library/`, download a fresh proposal and use a new output folder.

## Play locally

Add `--play` with a trusted Website export to prepare and launch in one
command. Use an existing temporary directory outside the sources and the
output. Website's historical staging script runs locally.

```powershell
# Set $website and $scratch to existing directories.
$env:TEMP = $env:TMP = $env:TMPDIR = $scratch
$trial = Join-Path $work "Midway trial 2"
node scripts/prepare-playtest.cjs "$library" "$proposal" "$trial" --play "$website"
```

When Play prints its loopback URL, compare both displayed definitions with
the receipt. Open the URL in separate private browser profiles for the test
players. Sign in with `host@example.test` and `one@example.test` using
test code `123456`. Use the host invitation for Midway and My Games for
Battle of Britain. E10 uses local test accounts, a disposable save directory
and sandbox payment settings with empty merchant, plan and subscription
maps. Only the staged Website is served. Keep the output folder and reports
outside any served directory.

Type `restart` in the same terminal to reopen Play on a new port with the
same revision and saves. Type `quit` or press Ctrl+C to stop the pilot and
discard its temporary data. Closing standard input also stops the pilot.
The verified output remains after a normal stop or an E10 staging failure.
To play an already prepared folder after inspecting it, pass its
`Library/` directly to E10. [Play and recovery guide](e10-draft-playtest.md)

Exit status `0` means preparation succeeded and, if requested, Play closed
normally. Status `1` denotes a failed step, and `2` denotes invalid usage.
A preparation failure stops the sequence before E10.

## Repeat the E16 checks

Set `$library` and `$website` to the verified tenth-wave exports, and
`$scratch` to a separate private temporary directory. The E16 suite uses
loopback HTTP and Node. To test actual E09 browser downloads, run the E09
suite in Chrome first with `NODE_PATH` pointing to a local Playwright
installation. Use a fresh `$e09Output` directory for each run. Without
`E16_E09_DOWNLOADS`, the E16 suite generates equivalent v1 test proposals.

```powershell
$env:LIBRARY_DIR = (Resolve-Path $library).Path
$env:WEBSITE_DIR = (Resolve-Path $website).Path
$env:TEMP = $env:TMP = $env:TMPDIR = (Resolve-Path $scratch).Path
$env:CHROME_BIN = "C:/Program Files/Google/Chrome/Application/chrome.exe"
$env:E09_OUTPUT = (Resolve-Path $e09Output).Path
node --test --test-concurrency=1 tests/scenario-duration-editor.test.cjs
if ($LASTEXITCODE) { throw "E09 download check failed" }
$env:E16_E09_DOWNLOADS = $env:E09_OUTPUT
node --test --test-concurrency=1 tests/e16-playtest.cjs
if ($LASTEXITCODE) { throw "E16 check failed" }
```

On the combined revision with E15, set `$env:E16_V2 = "1"` and repeat
the E16 command. The additional test generates the two wave proposals,
checks the Midway counts and limits and the Battle of Britain formation
and scoring, and prepares them in both orders. It checks the other family's
fingerprint at each step, opens Play on each final copy and compares both
printed fingerprints with the receipt.
