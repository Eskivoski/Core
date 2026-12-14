# V10 · Local cross-repository checks

Run this command before merging a Core or Website change that could affect
Play. Point it at reviewed local checkouts or source exports. The inputs are
trusted code because the check runs their servers, test files and staging
scripts locally. For a V05 export, run the [release verifier](v05-pilot-release.md)
with the manifest checksum obtained separately before using its directories.

## Run

Use Node 24, a local Playwright installation, and an installed Chrome or
compatible Chromium executable. Prepare an existing scratch directory
outside the source trees. Supply the complete historical IC 004 Server
directory from a trusted copy, including the files adjacent to `server.cjs`.

```powershell
node scripts/v10-cross-repository.cjs `
  --core 'C:/review/Core' `
  --website 'C:/review/Website' `
  --library 'C:/review/Library' `
  --historical-library 'C:/review/Library-e908087' `
  --legacy-server 'C:/review/IC004/Server/server.cjs' `
  --node-modules 'C:/review/tools/node_modules' `
  --chrome 'C:/Program Files/Google/Chrome/Application/chrome.exe' `
  --scratch 'C:/review/scratch'
if ($LASTEXITCODE) { throw 'Cross-repository checks failed' }
```

Core and Website may be separate candidate trees. Use source copies with their
tests and no local dependencies, output or save directories inside them.
`--library` takes the current Library with the M04 Midway definition and
Battle of Britain. `--historical-library` takes the pre-M04 Midway definition
from Library `e908087c1b9ee622bcddb69b2dbc612216d1e383`.

| Suite | Source | Library |
| --- | --- | --- |
| Full scenario and Website regression, including two IC 004 migrations | Core `tests/scenario-website.cjs` | Historical |
| Play and My Games with real Core, desktop keyboard and emulated touch | Website `tests/play-core-browser.cjs` | Current |
| Historical scenarios through results and restart | Core `tests/h06-browser.cjs` | Current |
| Midway and circuit through restart, organization and grants | Core `tests/t07-browser.cjs` | Current |

The staged runs use `/review/pilot`. The Core scenario regression uses its own
`/pilot` fixture and runs every test in the file. The command creates a new run
directory for temporary saves, account data and browser profiles. The existing
fixtures use dynamic loopback ports and disposable local accounts.

## Read the result

Each input tree has a SHA-256 over the UTF-8 JSON array of
`[relative POSIX path, file SHA-256]` pairs sorted by path. It covers the actual
working bytes, including any extra files, and excludes only root Git metadata.
Record the intended Git SHA or combined tree next to the observed fingerprint.
The IC 004 directory and the selected server entry point have separate hashes.
The command rechecks the input trees at the end.

The command emits JSON lines with the input fingerprints, each suite's
result, and the overall result. It exits with status 1 for a missing dependency,
failed, skipped, cancelled, pending or omitted case, timeout, or source changes
during a check. It requires the current baseline test names to complete and
checks the results of any additional tests in the same files. When changing a
baseline test's name, update its entry in V10 as part of the reviewed combination.
`--timeout-ms` sets the outer limit per suite (default 240000 ms). Existing
test-specific timeouts still apply. The other suites still run after a failure.
Use the named case or the source line to locate a failure. The report excludes
raw test logs, assertion values, filesystem paths, screenshots and browser data.

## Control revisions

Keep the same Core and both Library inputs and change only `--website`.
Website #25 merge `e610745e4d62765cf0ca598dd92fc1e98ea546a1` should fail the
visible lobby's cross-tab logout test. Website #26 head
`d45d97a688f557d19db38f7745d06a783a8ce013` should pass all four suites.

The command covers the named local browser suites in one Chromium executable.
Run any additional browser, accessibility or release-specific checks required
by the change during the audit.
