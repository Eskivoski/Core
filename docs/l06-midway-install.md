# L06 · Install one Midway release and retire the old laboratory

The installer only prepares a local directory. Switching traffic, changing
accounts and retiring services are separate operator decisions. Keep the
destination offline until every check succeeds.

## Install from a trusted checkout

Use Node 24 in a clean operator environment with a reviewed Core checkout
containing both L06 and L03. The installer invokes only its sibling
`scripts/midway-release.cjs verify`, by absolute path, from that checkout.
Keep the checkout, Node installation and module search paths under operator
control. Do not run tools from the delivery.

Obtain the approved **runtime** manifest SHA-256 through an independent
release record. Match the three Git commits and trees, V05 source digest,
`eskivoski.midway.runtime.v1` format and exact [Midway definition](l03-midway-release.md#selection)
against that record after verification. Wave 13 uses 1/1. The private
[M07-29 rehearsal](https://github.com/Eskivoski/Coordination/issues/31) uses E01 4/3
with definition `e28651f0ee7b79edb6b5827b0afff6dd902e2ac1da13a11d4edc7e3932f8d279`.
That rehearsal predates the dual package. The V05 digest identifies a
different artifact. Hashing an incoming file yourself cannot establish
approval.

For a dual release, verify both `scenario` (E01) and `scenarioV07` (6/5)
against [the reviewed identities](l03-midway-release.md#selection). Set
`MIDWAY_V07_RULES=1` for the installer to require the verified 6/5 entry
on all four checks. Set it separately on the installed service to select
6/5 for new rooms and keep 4/3 readable. Startup checks both definitions
before opening private data. An unset flag or `0` keeps E01 as the default.
Once a 6/5 room exists, disabling the flag leaves that room inaccessible.
Keep an independently verified dual installation with the flag enabled
and recover forward using a copy of the latest stopped state.

Use disjoint absolute local paths for the package, tools and destination.
Use a private existing parent with space for a full copy. Supply a new
name or an empty directory that may be replaced. Exclude links, mount
aliases, shared writers, auto-updaters and web roots. Keep exclusive
control of the trees and their parents for the whole run. Use a read-only
source. Set `$package`, `$digest` (64 lowercase hex characters) and
`$target` from the transfer and release record. Run from trusted Core.

```powershell
$install = (Resolve-Path scripts/midway-install.cjs).Path
$verify = (Resolve-Path scripts/midway-release.cjs).Path
$receipt = node $install --source $package --sha256 $digest --out $target
if ($LASTEXITCODE -ne 0) { throw "Installation failed" }
if (($receipt | ConvertFrom-Json).manifestSha256 -cne $digest) { throw "Wrong receipt" }
node $verify verify --dir $target --sha256 $digest
if ($LASTEXITCODE -ne 0) { throw "Target verification failed" }
```

L06 checks source, staged bytes, source again and the final directory
with L03. It checks file identities and metadata across the copy and
requires a matching JSON receipt and exit code zero at each check.
Staging uses an exclusive sibling workspace and same-filesystem rename.
Files are copied as bytes, one file in memory at a time. Set permissions
separately. An existing empty directory is parked until final verification
and replaced on success. Its original ACLs do not transfer.

On error stop the handoff. Normal failures remove owned files and restore
a parked directory. Foreign changes, access errors or interruption can
leave a target or a `.midway-install-*` workspace in the parent. Isolate
these, inspect the original empty directory and ownership, and reconcile
against the release record before manual cleanup. Never sweep a parent
by pattern. Retry in a fresh destination. Path checks cannot prevent a
hostile concurrent rename or guarantee power-loss recovery. A directory's
presence alone does not establish a successful install.

## Establish the actual starting point

The 16 December 2026 project survey recorded the following observations.
Recheck them on site before scheduling a cutover.

| Observed access | Evidence and limits |
| --- | --- |
| `midway.infotec.cc` | Classic IC 004 lobby offered two players. A second network had yet to join. |
| `eskivoski.infotec.cc` | Public Play returned `publicDemo: true`. Eight sampled site files matched Website #22 and the replica. The replica at `9eef1ca` differed from Website #27 in 15 files. |
| Private Tailscale pilot on port 8791 | Sign-in required. Two client files matched earlier revisions. Player entitlements were unverified. |
| Wave 13 | Local rehearsal used two profiles with disposable data. Neither remote game client was established as this release. |

1. Inventory DNS, certificates, listeners, proxy routes, actual document
   roots, resolved paths, caches, service identities, startup and restart
   rules, data stores, identity projects, backups and shared dependencies.
   Record the running processes and versions independently of Git. A few
   matching HTTP responses cannot identify the entire installation.
2. Trace the updater for `salvaalba-dev/eskivoski-website` to its actual
   triggers, branch, checkout, cleanup scope and destinations. Check for
   other consumers of that tree or job. Save its settings and last good
   state. Exclude the laboratory from updates, restarts and pruning.
   If shared, isolate this site first. Drain pending runs and verify the
   exclusion through a scheduled cycle. Block the switch if any writer
   can still replace the approved site. No replica sync is needed.
3. Set a maintenance window, freeze admissions and orders, pause clocks,
   drain requests and stop all writers to affected stores. Confirm exit
   and account for unacknowledged actions by revision and history.
   Coordinate shared writers with their owners. Keep unrelated sites up.
4. Inventory all stopped rooms, saves, histories, definitions, flags,
   invitation and profile SQLite databases, associated WAL, SHM or journal
   files, bindings, access and P1 stores, provider configuration, keys,
   service definitions, proxy configuration and old software. Capture
   provider recovery arrangements separately. Hash relative file names
   and bytes independently. Preserve a consistent encrypted offline copy
   with restricted access, retention and a tested restore on another
   private copy. Investigate pending journals before reopening. Never copy
   a running SQLite file by itself. Protect even rooms absent from My Games.

## Prepare an independent environment

Use new environment-specific state. Preserve old stores for recovery.
Do not import accounts, access references, keys, sessions, databases,
game saves, logs or mail configuration from another installation.

- Apply the integrated L01 validation and permissions before startup.
  Keep release ownership with the installer. Give the service read and
  traversal access only as needed. Give the static server read access
  only to `Website/`. Use restrictive ACLs or private directories (0700)
  and files (0600) for secrets and state. Grant the service writes only
  to its own private state and required log locations. Allow SQLite to
  create sidecars in its private directory. Test rights under each
  actual service identity. Keep temporary files and logs outside all
  public and package trees.
- Set `HOST=127.0.0.1`, a dedicated `PORT`, `PUBLIC_ORIGIN` to the exact
  HTTPS origin without a path, `PUBLIC_BASE_PATH=/play/midway` and
  `TRUSTED_PROXY_IP` to the actual immediate trusted peer. Resolve
  `LIBRARY_DIR` to the installed Library. Use a new absolute `DATA_DIR`
  and a private `profiles-and-invitations.sqlite` there. Confirm the
  effective database path and invitation limit. Keep a single writer.
- Provision separate `MIDWAY_ACCESS_FILE`, `MIDWAY_PAYMENTS_FILE`,
  `MIDWAY_SESSION_SECRET_FILE`, `MIDWAY_SUPABASE_AUTH_URL` and
  `MIDWAY_SUPABASE_PUBLISHABLE_KEY` through private configuration.
  Verify provider origin and mail restrictions. For rehearsal use a local
  identity and mail double, empty access references, P1 version 2 sandbox
  with empty merchants, plans and subscriptions, and the test host's
  verified ID and email in `developers`. Use a separate verified guest
  without host rights. Check quota, revocation and reauthentication.
  Keep all pilot, preview, local reference and demo-only modes off.
  Leave both remote organization switches unset for baseline acceptance.
- Run `node Core/server/midway-service.cjs` from the installed root only
  after verification. Check that the service cannot reach source trees.
  Route HTTPS `/` to Website and give `/play/midway` and its descendants
  priority, preserving the prefix, query, method, Host, Origin and cookies
  to loopback. Replace any client-supplied `X-Midway-Client-IP` at the
  trusted proxy with the validated client address. Restrict direct access.
  Disable shared caching of API, session and room responses. Redact logs
  and evidence, including account data, cookies, codes and invitation URLs.
  Deny directory listings and direct access to Core, Library, manifest,
  tools, private stores and backups.

## Switch and prove the served version

1. Behind maintenance access, switch Website and the game route together
   to the verified release. Retain the prior configuration offline.
   Purge stale intermediaries. For each serving instance verify its
   resolved static root, process entry point, effective Library and private
   data paths. Re-run L03 on disk after startup and after restart.
2. From a clean browser and through the intended hostname, compare decoded,
   uncached response bytes for the homepage, installed `pilot-settings.js`,
   site scripts and unchanged Core client scripts/styles against their
   manifest entries. Check rendered game HTML separately because Core
   substitutes routes. Confirm all requests reach the intended origin and
   no protected file is available. Repeat after the updater's next cycle.
3. Check anonymous `GET /play/midway/api/access` for `midway-1942`,
   `publicDemo: false`, `pilotLogin: false` and `supabaseLogin: true`.
   Confirm empty initial state. Exercise L05 with two profiles through
   Play, creation, private invitation, opposite seats, clock, private
   views, pause, disconnect, My Games, restart, finish and replay.
   Reject a third profile and invitation reuse. Repeat optional cases
   with `MIDWAY_REMOTE_ORGANIZATION=1` first and only then
   `MIDWAY_REMOTE_GROUPING=1` on separate compatible data.
4. On failure keep admissions closed and follow recovery below. On success
   open the new route to authorized testers and confirm the journey with
   two people on different networks. Record only the release digest,
   tested flags, redacted results and remaining gaps. Keep automated and
   human evidence separate.
5. Once the replacement is confirmed, remove obsolete links and routes
   to classic, demo and private pilot, then disable their dedicated
   processes, restart triggers and obsolete updater targets. Recheck
   shared authentication, certificates and other sites before revoking
   unused credentials or retiring network rules and DNS. Verify old
   entry points cannot serve games and only the approved pair remains.
   Retain protected recovery material under the agreed retention policy.

## Recover or repeat

On any mismatch, stop admissions and the new writer, take another full
checkpoint and protect both generations. Test the previous software on
an independent copy of the latest stopped state. Verify every room's
exact definition, save and history versions, organization and grouping
capabilities, account bindings, grants, revocations, SQLite integrity,
seat privacy, replay and cold re-entry. Startup alone can run retention.
Never let two versions write the same store. The [standard reader](check-scenario-revisions.md)
has limited format coverage and [V11](v11-pilot-saves.md) requires its own
pilot layout and V05 exports. Neither certifies a runtime rollback.

Only restore a compatible Website, Core, Library, private configuration
and matching data together. If no new writes occurred, verify that against
the checkpoint first. If progress exists, preserve the latest data. Block
rollback if any room, identity or history cannot be reconciled, including
an organized room with its capability disabled. Keep the compatible
release available and recover forward on fresh copies. Never overwrite
newer saves with the pre-cutover backup. Recheck the served version and
permissions before reopening. See [V06 recovery](v06-rollback.md).

For transfer, repeat the install command with the **same approved digest**
and unchanged package in a second empty location. Use a different origin,
provider, secrets and empty private stores. Deny access to the first
installation. Confirm the first session and invitation cannot grant access,
no old games or accounts appear, and a new room survives restart. Verify
both installations again. A content change requires a new release and
acceptance run. Production requires a separate decision.

## Isolated installer checks

For the [M07-29 package and rollback rehearsal](../tests/midway-v07-release.cjs)
use a trusted Core worktree containing the test, with sibling Library,
Website and Coordination Git worktrees. Use the exact input objects in
[the build fixture](../tests/fixtures/m07-29-packages.cjs) and Coordination
`c8ff8ab72828bc40eb901527640adaa02eba1525`. Provide three clean sibling Core
worktrees named `Release220` at `04a118cbdca6793ae6da2f886d401df335c7565d`,
`Prior` at `a57cfce926f5d234c0738eec92c3f4ce4b5d02d3` and
`E01` at `e7e5e30e2dc72372918aae9e3db6d53ca84ecc41`. The latter verifies
the historical runtime independently. The older exporter rejects its own
source screenshots, so the historical reconstruction uses Prior's tools.
Set `$scratch` to a new private directory outside the checkouts. Use Node 24,
Git and OpenSSL 3. Set `OPENSSL_BIN` if needed. Run from Core in PowerShell.

The original recipe above uses the #220 test inputs and its matching test
runner. For a dual release use the new runner and set both Core and
`Release220` to the reviewed combined commit. Keep `Prior` and `E01`
unchanged. Use Library `f0d340a2036a383ceea1247df929df2099dfe68a`, Website
`1712df73520559ea8dcc2fa78551b3d43a6d06a9` and Coordination
`65cabdcc3d8f7a30b39f07b656249dff95cf63e3`. Supply the full Core SHA
and the two external manifest digests from the reviewed build record
before running the commands below.

```powershell
$env:M07_RELEASE_V07_PINS = "$($coreSha):$($sourceSha256):$($runtimeSha256)"
```

```powershell
$env:TEMP = $env:TMP = $env:TMPDIR = (Resolve-Path $scratch).Path
$env:M07_RELEASE_LAB = Join-Path $env:TEMP "packages"
$env:COORDINATION_DIR = (Resolve-Path ../Coordination).Path
node tests/fixtures/m07-29-packages.cjs
if ($LASTEXITCODE) { throw "Package rehearsal failed" }
node --test --test-concurrency=1 tests/midway-v07-release.cjs
if ($LASTEXITCODE) { throw "Recovery rehearsal failed" }
```

Keep the four verified copies private. They contain reference media even
when the route is disabled. The tests use temporary synthetic accounts,
loopback services and separate cold copies. They exercise the real installed
entry points and a separate test-only 6/5 process. The dual rehearsal
also starts real 6/5 solo and PvP rooms alongside older E01 saves in both
formats. It checks recovery on the second installation and rejection on
isolated older readers and in E01-only mode. Prior can preserve E01
charts on disk but cannot show or checkpoint them. Block a rollback that
would strand those players. Keep the compatible v.07 installation available.

### Installer fault injection

From trusted Core, set the temporary directory to an absolute private
scratch path outside the checkout. The tests create their own minimal
contract fixture and verifier double. They require hard links and directory
links (junctions on Windows). Run the installation procedure above with
real L03 and the integrated package separately.

```powershell
$env:TEMP = $env:TMP = $env:TMPDIR = $scratch
node --test --test-concurrency=1 tests/l06-midway-install.cjs
if ($LASTEXITCODE) { throw "Installer checks failed" }
```
