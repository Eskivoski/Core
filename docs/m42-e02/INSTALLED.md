# M42-E02 · Phase 10 installed-service rehearsal

**Candidate only.** This extends the [phase 9 laboratory rehearsal](LAB.md) to the installed service. The normal installer still rejects this package. The explicit paired mode accepts only the digest below. No external catalog, pilot credentials or live data belong in the package.

## Build and verification

Use external tools from this phase and the two V05 exports described in LAB.md. For both exports replace the Core source commit with `9931b72ad8e80e0087c8424ee0ca1b770597e517`. Keep Website and both Library pins unchanged. The service commit precedes the final tooling commit so the tools can pin its resulting bytes. Do not substitute branch heads. Run in PowerShell from Core with new private paths outside all repositories.

```powershell
$hash = '95f4cb669fa8ada698a565a983196b2305f52a4c3c097ccafd6b66a86dd3bddf'
node scripts/midway-edition-lab.cjs build-pair "$base/src1" "$base/src2" "$base/paired"
if ($LASTEXITCODE) { throw 'Build failed' }
node scripts/midway-edition-lab.cjs verify-pair "$base/paired" $hash
if ($LASTEXITCODE) { throw 'Verification failed' }
node scripts/midway-install.cjs --paired --source "$base/paired" --sha256 $hash --out "$base/installed"
if ($LASTEXITCODE) { throw 'Installation failed' }
$env:MIDWAY_PAIRED_DIR = "$base/installed"
$env:LIBRARY_DIR = (Resolve-Path ../E01).Path
node --test --test-isolation=none tests/l01-midway-service.test.cjs
if ($LASTEXITCODE) { throw 'Installed checks failed' }
```

For the supplied ZIP, verify SHA-256 `958db55990ec0a78e94367ce874c0a49acb5ff62eb200e0403959ca118657a5b`, extract into a fresh paired directory and start at verify-pair. The test process uses an E01 checkout, temporary private fixtures, mock authentication and a loopback listener. Do not carry its environment into a service.

## Activation policy

Use Core/server/midway-service.cjs with the existing installed-service controls. Leave LIBRARY_DIR and SCENARIO_CATALOG_FILE unset. The paired runtime has fixed E01/Library and E02/Library roots. MIDWAY_NEW_EDITION defaults to E01. Only E01 and E02 are valid. Stop the isolated service, back up its private state including the invitations database and record the selected edition before each change. Set MIDWAY_NEW_EDITION to E02 and restart for E02 creation. To revert creation, stop, back up and restart the same package with E01. Keep both definitions and current data while either edition has rooms. An E01-only binary cannot recover E02 saves.

## Evidence and outstanding work

Two builds produced the same 187-file payload manifest. The extracted ZIP verified. The regular installer refused the paired package before creating a destination. Explicit installation and all three installed-service tests passed on Windows with Node 26.13.1. Each restart used the installed entry point, created a new PvP lobby and reopened every earlier host view through the authenticated control protocol. The three phase 9 checks also passed independently.

The installed test covers lobby persistence. In-play tests with both seats and both save formats ran on the phase 9 lab server. Before promotion, repeat in-play acceptance with real accounts, a computer and phone on separate networks. Complete the solo matrix, investigate balance and latency, validate real archived saves and rehearse operational recovery with a protected backup. No deployment or release approval is implied.
