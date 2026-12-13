# Save and history compatibility

V02 compares the output of a trusted writer with the current reader on the
same disposable game. It uses both participant accounts, a third account
without a seat, loopback servers on dynamic ports and temporary storage.
No account data, keys or binary saves belong in the repository.

## Reader matrix

| Writer and definition | Save / history | Reader and history contract | Missing support |
| --- | --- | --- | --- |
| IC 004 PvP | Neither marker, no definition | First compatible Midway archive in catalog order. Use the original seat and its private account binding. Older captures only have `base`. | With only M04, the bound participant receives 409. |
| B01 with db385da or e908087, previous and current Core with M04 | 1 / 1 | Exact resolved definition, including historical counters and chart when present. Works with organization enabled or disabled. | An absent definition gives the participant 409. |
| Previous and current Core with M04 and organization | 2 / 2 | Same chart fingerprint as 1 / 1. Requires the local organization reader and its allocation history. | Missing archive or disabled organization gives the participant 409. |
| Previous and current circuit | 1 / 1 | Opt-in circuit adapter, `circuit/` storage. Public flight log after each accepted turn. Only one's own aircraft offers actions. | An absent definition hides the room and returns 404. |
| Current Battle of Britain | 1 / 1 | Opt-in historical adapter, `historical-air/` storage. One public entry per resolved round, including both designations. A pending order stays private. | An absent definition hides the room and returns 404. |

The Midway replay endpoint returns 403 to a participant until the game ends.
At the end both participants can review both sides. Perspective filters in
the client are presentation controls. The comparison covers all frames,
reports and audit entries. Neither turn-based pilot has this endpoint. Their
state responses carry the public log. Both adapters replay the private order
sequence during recovery and check the resulting state.

### Which check to use

- [The standard inventory](check-scenario-revisions.md) scans one directory
  level and loads a standard Midway catalog. It supports IC 004 with a
  compatible archive and standard 1 / 1 rooms. It rejects 2 / 2 and catalogs
  requiring either opt-in pilot. A successful root scan says nothing about
  nested saves. Run it on a separate standard inventory for those formats.
- `createRoomFormat` checks the header against the selected definition and
  calls that adapter's restore function. `createCatalog` selects a definition
  and can explicitly enable the turn-based families. The standard catalog
  reader alone cannot validate 2 / 2. The [T06H reader](t06h-midway-organization.md)
  validates allocation events, retired instances, roster and receipts. The
  turn-based room lifecycle also checks participant, revision and seat bindings.
- V02 exercises the real HTTP readers using generated fixtures. It does not
  scan an operator's data, verify backups or rehearse a deployment. The
  Midway checks validate structure and identity. They cannot establish
  that every historical event was originally played as recorded.

## Reproduce

Use Node 24, Playwright and Chrome. Set `NODE_PATH` if Playwright is installed
outside the checkout. Use complete trusted offline exports. These tests run
code from the historical writers. The tests pin the server entry files
(normalized LF) and resolved definitions to catch swapped inputs. Verify the
complete exports independently before use.

| Input | Source |
| --- | --- |
| `MIDWAY_LEGACY_SERVER` | `Server/server.cjs` from the IC 004 archive af72f4a |
| `M04_B01_SERVER` | `server/server.cjs` from Core `2d7a57d84f170e67b9a1eab77e1a77251ae1793f` |
| `V02_PREVIOUS_CORE` | Core `7b11a51d0d1d8b005d289b8fa7fd3721c43ef9a9` |
| `M05_ORIGINAL_LIBRARY` | Library `db385dacc897f311608f9561144e351da6751307` |
| `V02_E908087_LIBRARY` | Library `e908087c1b9ee622bcddb69b2dbc612216d1e383` |
| `M04_LIBRARY_DIR` | Library `86f72bd868ecfdadc4ac8a0956973a8e8dc2cc88` |
| `LIBRARY_DIR` | Library `6ab9810c555171619bfdcbc914edb0526456d0c6` |

From the Core checkout, with a private empty scratch directory and the
exports alongside it, run the following PowerShell commands.

```powershell
$env:TEMP = $env:TMP = $env:TMPDIR = (Resolve-Path ../sandbox).Path
$env:CHROME_BIN = "C:/Program Files/Google/Chrome/Application/chrome.exe"
$env:MIDWAY_LEGACY_SERVER = (Resolve-Path ../IC004/Server/server.cjs).Path
$env:M04_B01_SERVER = (Resolve-Path ../Core-B01/server/server.cjs).Path
$env:V02_PREVIOUS_CORE = (Resolve-Path ../Core-previous).Path
$env:M05_ORIGINAL_LIBRARY = (Resolve-Path ../Library-db385da).Path
$env:V02_E908087_LIBRARY = (Resolve-Path ../Library-e908087).Path
$env:M04_LIBRARY_DIR = (Resolve-Path ../Library-M04).Path
$env:LIBRARY_DIR = (Resolve-Path ../Library).Path
node --test --test-concurrency=1 tests/v02-midway-recovery.test.cjs tests/v02-midway.cjs tests/v02-turns.cjs
if ($LASTEXITCODE) { throw "V02 compatibility checks failed" }
```

Expect 14 passing tests and zero skips. Only the four Midway recovery
regressions are part of `tests/*.test.cjs`. They need the usual Midway
Library. The two explicit integration files fail on missing inputs.

## Interpreting the evidence

1. Midway games start through the original HTTP writer. After stopping it,
   the test advances the disposable room using that release's engine, capture
   and persistence functions. It keeps the in-progress and completed binaries
   separately. This bypasses wall-clock scheduling. Organization includes
   split, redistribution and a pending transfer followed through landing.
   [B08](b08-midway-organization.md) and T06H cover reunion and retries.
2. Each read trial starts from a fresh binary copy. The test compares the
   originals and trial files byte for byte after reads, rejection, archive
   restoration and zoom, before stopping the reader. A graceful shutdown
   can persist loaded rooms. An IC 004 upgrade in memory must leave the
   source untouched until an ordinary write.
3. The comparisons exclude the boot epoch and transient Midway presence.
   IC 004 gains room metadata, checked separately. For completed games the
   replay digest includes projected counters. Removing only those projections
   must recover the saved frame data. The confirmed home, origin and persistent
   child ID are checked independently at different replay times.
4. The turn-based writers produce pending and completed saves entirely
   through HTTP. A private copy changes the route or scoring without changing
   the manifest version. Adding the original archive restores both views.
   Two different pending sectors after the same first round must yield
   identical RAF views, excluding room ID and boot epoch.
5. Chrome checks current clients at desktop size after restoration with
   actual zoom controls, including a change of perspective in finished
   Midway. These checks cover writes, bytes and participant views. They
   make no claim about physical devices or assistive technology.

Use the [H06 and T07 journeys](h06-historical-pilot.md) separately for Website
navigation and the [standard revision suite](check-scenario-revisions.md#reproduce-the-tests)
for catalog ordering, partial headers and malformed binaries. The latter
uses e908087 as `LIBRARY_DIR`, unlike the V02 command above.
