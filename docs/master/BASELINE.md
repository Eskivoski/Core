# Release matrix and verification

The [M42-E02 phase 9 laboratory package](../m42-e02/LAB.md) is a separate candidate. Its dual catalog and generated test rooms do not change this installation record.

M42-E01 · Master 5.6.4 (working copy) · 25 December 2026

**Laboratory last verified on 25 December 2026 at 11:02 UTC.** [Core #156](https://github.com/Eskivoski/Core/pull/156) and [Core #158](https://github.com/Eskivoski/Core/pull/158) shipped together in `M42-E01-a24709122-e1cbfe687.zip`. [Deployment evidence](#last-deployed-checks)

| Repository | Deployed commit | Ownership |
| --- | --- | --- |
| [Core](https://github.com/Eskivoski/Core/tree/a247091225a0a91a981eae2221b6936add09048a) | [`a24709122`](https://github.com/Eskivoski/Core/commit/a247091225a0a91a981eae2221b6936add09048a) | Simulation, room service, shared game UI |
| [Library](https://github.com/Eskivoski/Library/tree/c0cb026538b1a98df7b2f97f14c5c42c451cce0c) | [`c0cb02653`](https://github.com/Eskivoski/Library/commit/c0cb026538b1a98df7b2f97f14c5c42c451cce0c) | Unit types, scenario instances, rules data, art |
| [Website](https://github.com/Eskivoski/Website/tree/e1cbfe687b015c8551eced4cfb84e36603c8b890) | [`e1cbfe687`](https://github.com/Eskivoski/Website/commit/e1cbfe687b015c8551eced4cfb84e36603c8b890) | Play, account shell, lobby and saved games |

## Machine-readable record

The installed runtime contains 122 files. The scenario and rules remain at versions 4 and 3. Use the manifest digest to check an extracted package and the bundle digest to check the original archive.

```json
{
  "master": "5.6.4",
  "documentationTag": null,
  "edition": "M42-E01",
  "runtimeTag": null,
  "verifiedAt": "2026-12-25T11:02:30Z",
  "repositories": {
    "Core": "a247091225a0a91a981eae2221b6936add09048a",
    "Website": "e1cbfe687b015c8551eced4cfb84e36603c8b890",
    "Library": "c0cb026538b1a98df7b2f97f14c5c42c451cce0c"
  },
  "scenario": {
    "id": "midway-1942",
    "version": 4,
    "ruleset": "aeronaval.midway",
    "rulesVersion": 3
  },
  "definitionSha256": "e28651f0ee7b79edb6b5827b0afff6dd902e2ac1da13a11d4edc7e3932f8d279",
  "runtimeManifestSha256": "8c98d1a8e8bf5ccdaf991b06a5b36087a4ef80f1a6f74e183486f4f87fee3ce7",
  "runtimeFiles": 122,
  "bundleSha256": "c5bb4d9b50c031b9bbc4aa185739ee279df81932250b4fe6db96d861119bad2a",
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
  "automatedSoloRuns": 0,
  "matchingPvpReplayFrames": 422,
  "mergedNotDeployed": null
}
```

## Deployed contact changes

The contact changes first shipped with Core [54f277301](https://github.com/Eskivoski/Core/commit/54f277301af37e04f11b0ecc07d39d587365e8d6) and Library [c0cb02653](https://github.com/Eskivoski/Library/commit/c0cb026538b1a98df7b2f97f14c5c42c451cce0c). They remain active with the same scenario definition.

- **[Core #153](https://github.com/Eskivoski/Core/pull/153).** Zoom in sits on the left. Ship counters stay at chart positions. Enemy contact detail follows the information available to the viewer.
- **[Library #36](https://github.com/Eskivoski/Library/pull/36).** The [balance file](https://github.com/Eskivoski/Library/blob/c0cb026538b1a98df7b2f97f14c5c42c451cce0c/scenarios/midway-1942/deployment/balance.json) sets both lifetimes to 30 simulated minutes.
- **Checks.** 53 of 54 regression checks passed. The IC 004 final-state comparison failed in the US demo on the previous main as well. Six seeded Edition 1 runs and six historical runs matched their respective baselines across both sides and all three modes after excluding the new observation metadata. Investigate historical equivalence separately.
- **Browser acceptance.** Local HTTPS with two automated seats reached minute 420 after a disconnect, restart and re-entry. Both replays matched across 422 frames. [Contact tests](../../tests/midway-contact-memory.test.cjs) covered both sides, category disclosure, selection, zoom, expiry and alternate lifetimes. The five human runs remain open.

## Last deployed checks

**Package.** All 122 files from the merged Core revision matched the tested candidate. Compared with [#155](https://github.com/Eskivoski/Core/pull/155), only `interface/web/index.html`, `game.js` and `text.js` changed in the runtime. The simulation, scenario data and save format stayed the same.

**Recovery.** The operator rehearsed a restart on isolated copies, verified a private backup and activated the package at 10:55 UTC. All three saved games matched the backup field by field after activation. All four profiles were preserved.

**Public verification.** The lab served 34 matching resources over HTTPS. Checks covered the [compact headers](GAME.md#compact-headers), the complete panel stylesheet, nine zoom levels, grouping, five localized titles and protected access to My Games.

**Local verification.** The header review at [ca3de6767](https://github.com/Eskivoski/Core/commit/ca3de6767ccc04e66c341895e881cb724f3cbb92) passed 34 checks. The combined package passed eight interface checks, six accessibility checks and one assisted two-seat HTTPS run. Both sides were checked at 1440, 390 and 320 CSS pixels, with touch emulation on mobile. After disconnection, restart and recovery the game reached minute 420. Both replays matched across 422 frames.

**Open evidence.** The [five human runs](PLAYTEST.md) remain open. Seven archived V13 checks still expect the earlier My Games response and also failed before #155.

## Reproduce the checks

Use Node 24, Git, Chrome, Playwright and OpenSSL 3. Start in Core with clean sibling checkouts. Use [source export](../v05-pilot-release.md), [runtime verification](../l03-midway-release.md) and [browser acceptance](../l05-web-pvp.md). Use the deployed set above in place of historical examples. Keep scratch data outside the repositories.

For the isolated Edition 1 rehearsal set `MIDWAY_REMOTE_ORGANIZATION=1`, `MIDWAY_REMOTE_GROUPING=1`, `L05_V17=1`, `L05_FAST=1` and `L05_DEFINITION_SHA256` to the definition digest above. Point `MIDWAY_RUNTIME_DIR` at the corresponding verified package and `MIDWAY_RUNTIME_SHA256` at its verified manifest digest. Test flags belong in the isolated process. Never accelerate a human game.

Representative checks in Core include [hidden controls and right-drag measurement](../../tests/midway-disabled-controls.test.cjs), [formation scheduling](../../tests/formation-route.test.cjs), [TF commands](../../tests/midway-task-force-waypoints.test.cjs), [air and naval routes](../../tests/midway-waypoint-chart.test.cjs), [control and renewal](../../tests/midway-session-renewal.test.cjs) and [two-seat acceptance](../../tests/l05-web-pvp.cjs).
