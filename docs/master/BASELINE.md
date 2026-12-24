# Release matrix and verification

M42-E01 · Master 5.6.2 · 24 December 2026

**Deployed 24 December 2026 at 09:26 UTC.** [Core #150](https://github.com/Eskivoski/Core/pull/150) is live in the [lab](https://eskivoski.infotec.cc/). Naval counters can overlap during deployment. Proximity grouping starts with play.

The game tag `m42-e01-r20261224.1` points to the exact deployed commits in all three repositories. Check out the tag separately in each repository to reproduce the source set. The Core documentation tag `master-v5.6.2` identifies this handover. Never substitute a later README commit when comparing package hashes.

| Repository | Deployed commit | Ownership |
| --- | --- | --- |
| [Core](https://github.com/Eskivoski/Core/tree/m42-e01-r20261224.1) | [`5d1615b07`](https://github.com/Eskivoski/Core/commit/5d1615b0762f4b3d32b4260bf6c704dccda2e675) | Simulation, room service, shared game UI |
| [Library](https://github.com/Eskivoski/Library/tree/m42-e01-r20261224.1) | [`fe0ca10e2`](https://github.com/Eskivoski/Library/commit/fe0ca10e2cd565ce558c71c3a691783b2f63489c) | Unit types, scenario instances, rules data, art |
| [Website](https://github.com/Eskivoski/Website/tree/m42-e01-r20261224.1) | [`5d6ebfc4b`](https://github.com/Eskivoski/Website/commit/5d6ebfc4bd5519eb649c76109cc2b222fac3f2cf) | Play, account shell, lobby and saved games |

## Machine-readable record

The installed runtime contains 122 files. The scenario and rules remain at versions 4 and 3. Use the manifest digest to check an extracted package and the bundle digest to check the original archive.

```json
{
  "master": "5.6.2",
  "documentationTag": "master-v5.6.2",
  "edition": "M42-E01",
  "runtimeTag": "m42-e01-r20261224.1",
  "verifiedAt": "2026-12-24T09:26:56Z",
  "repositories": {
    "Core": "5d1615b0762f4b3d32b4260bf6c704dccda2e675",
    "Website": "5d6ebfc4bd5519eb649c76109cc2b222fac3f2cf",
    "Library": "fe0ca10e2cd565ce558c71c3a691783b2f63489c"
  },
  "scenario": {
    "id": "midway-1942",
    "version": 4,
    "ruleset": "aeronaval.midway",
    "rulesVersion": 3
  },
  "definitionSha256": "e28651f0ee7b79edb6b5827b0afff6dd902e2ac1da13a11d4edc7e3932f8d279",
  "runtimeManifestSha256": "53ef8767a67fee095dfbbd7390e13839946c46d8786ea8fcf186777aa9dafe3e",
  "runtimeFiles": 122,
  "bundleSha256": "2b359c79695f080be3982a86fe9cfbe662e89d0172dec0f8694042729c4aca65",
  "humanAcceptance": "open",
  "humanRuns": {
    "demo": [
      "us pending",
      "jp pending"
    ],
    "ai": [
      "us pending",
      "jp pending"
    ],
    "pvp": [
      "two humans pending"
    ]
  },
  "automatedSoloRuns": 4,
  "matchingPvpReplayFrames": 422
}
```

## What was verified

- **Package.** All 122 runtime files matched the tested candidate. Only `game.js` changed from the 5.6.1 runtime. All 26 Website files, scenario data and rules stayed the same.
- **Recovery.** Both saved games opened in isolation before activation. After a private backup and the switch, every saved field, profile and invitation matched. The lab and sign-in services passed their checks.
- **Public site.** We verified 34 resource hashes over HTTPS, including the deployed map code. We also checked the scenario, labels, hidden controls, zoom configuration and signed-out access restrictions.
- **Local audit.** All 59 targeted checks passed. The [deployment test](../../tests/midway-deployment-overlap.test.cjs) covered both sides at nine zoom levels. A separate assisted HTTPS game with reconnection reached minute 420 with 422 matching replay frames.
- **Human acceptance remains open.** See the [mode matrix](MODES.md) for solo evidence. Physical touch, screen readers and two people on separate networks still need independent checks.

## Reproduce the checks

Use Node 24, Git, Chrome, Playwright and OpenSSL 3. Start in Core with clean sibling checkouts. Use [source export](../v05-pilot-release.md), [runtime verification](../l03-midway-release.md) and [browser acceptance](../l05-web-pvp.md). Use the three commits above in place of historical examples. Keep scratch data outside the repositories.

For the isolated Edition 1 rehearsal set `MIDWAY_REMOTE_ORGANIZATION=1`, `MIDWAY_REMOTE_GROUPING=1`, `L05_V17=1`, `L05_FAST=1` and `L05_DEFINITION_SHA256` to the definition digest above. Point `MIDWAY_RUNTIME_DIR` at the verified package and `MIDWAY_RUNTIME_SHA256` at its verified manifest digest. Test flags belong in the isolated process. Never accelerate a human game.

Representative checks in Core include [hidden controls and right-drag measurement](../../tests/midway-disabled-controls.test.cjs), [formation scheduling](../../tests/formation-route.test.cjs), [TF commands](../../tests/midway-task-force-waypoints.test.cjs), [air and naval routes](../../tests/midway-waypoint-chart.test.cjs), [control and renewal](../../tests/midway-session-renewal.test.cjs) and [two-seat acceptance](../../tests/l05-web-pvp.cjs).
