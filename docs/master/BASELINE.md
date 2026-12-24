# Release matrix and verification

M42-E01 · Master 5.6.3 · 24 December 2026

**Laboratory last verified on 24 December 2026 at 11:44 UTC.** [Core #152](https://github.com/Eskivoski/Core/pull/152) is the recorded [lab](https://eskivoski.infotec.cc/) build. Use the three deployed commits below. The previous game tag `m42-e01-r20261224.1` belongs to #150. The documentation tag `master-v5.6.3` identifies this handover.

| Repository | Deployed commit | Ownership |
| --- | --- | --- |
| [Core](https://github.com/Eskivoski/Core/tree/5eea2717437b185ca261b838bc7513b0e6ac8035) | [`5eea27174`](https://github.com/Eskivoski/Core/commit/5eea2717437b185ca261b838bc7513b0e6ac8035) | Simulation, room service, shared game UI |
| [Library](https://github.com/Eskivoski/Library/tree/bcbfce81758edf5f688a9548954fb4b4a2578074) | [`bcbfce817`](https://github.com/Eskivoski/Library/commit/bcbfce81758edf5f688a9548954fb4b4a2578074) | Unit types, scenario instances, rules data, art |
| [Website](https://github.com/Eskivoski/Website/tree/e1cbfe687b015c8551eced4cfb84e36603c8b890) | [`e1cbfe687`](https://github.com/Eskivoski/Website/commit/e1cbfe687b015c8551eced4cfb84e36603c8b890) | Play, account shell, lobby and saved games |

## Machine-readable record

The installed runtime contains 122 files. The scenario and rules remain at versions 4 and 3. Use the manifest digest to check an extracted package and the bundle digest to check the original archive.

```json
{
  "master": "5.6.3",
  "documentationTag": "master-v5.6.3",
  "edition": "M42-E01",
  "runtimeTag": null,
  "verifiedAt": "2026-12-24T11:44:04Z",
  "repositories": {
    "Core": "5eea2717437b185ca261b838bc7513b0e6ac8035",
    "Website": "e1cbfe687b015c8551eced4cfb84e36603c8b890",
    "Library": "bcbfce81758edf5f688a9548954fb4b4a2578074"
  },
  "scenario": {
    "id": "midway-1942",
    "version": 4,
    "ruleset": "aeronaval.midway",
    "rulesVersion": 3
  },
  "definitionSha256": "e28651f0ee7b79edb6b5827b0afff6dd902e2ac1da13a11d4edc7e3932f8d279",
  "runtimeManifestSha256": "d8d0855128faccdb34ebdd4d544a806612a70df1634fb07b9e6804f8c14f0993",
  "runtimeFiles": 122,
  "bundleSha256": "5c67e456ce775b8183291238820dff128c165d68880d6a9bcf093cc40b93bccb",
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
  "mergedNotDeployed": {
    "Core": "54f277301af37e04f11b0ecc07d39d587365e8d6",
    "Library": "c0cb026538b1a98df7b2f97f14c5c42c451cce0c",
    "Website": "e1cbfe687b015c8551eced4cfb84e36603c8b890"
  }
}
```

## Merged on GitHub, pending deployment

Use Core [54f277301](https://github.com/Eskivoski/Core/commit/54f277301af37e04f11b0ecc07d39d587365e8d6) and Library [c0cb02653](https://github.com/Eskivoski/Library/commit/c0cb026538b1a98df7b2f97f14c5c42c451cce0c) with the same Website revision. The two code PRs were tested together. Their merge trees match the audited candidates. The 122 runtime files matched across the Library index update. The scenario definition digest is unchanged.

- **[Core #153](https://github.com/Eskivoski/Core/pull/153).** Zoom in sits on the left. Ship counters stay at chart positions. Enemy contact detail follows the information available to the viewer.
- **[Library #36](https://github.com/Eskivoski/Library/pull/36).** The [balance file](https://github.com/Eskivoski/Library/blob/c0cb026538b1a98df7b2f97f14c5c42c451cce0c/scenarios/midway-1942/deployment/balance.json) sets both lifetimes to 30 simulated minutes.
- **Checks.** 53 of 54 regression checks passed. The IC 004 final-state comparison failed in the US demo on the previous main as well. Six seeded Edition 1 runs and six historical runs matched their respective baselines across both sides and all three modes after excluding the new observation metadata. Investigate historical equivalence separately.
- **Browser acceptance.** Local HTTPS with two automated seats reached minute 420 after a disconnect, restart and re-entry. Both replays matched across 422 frames. [Contact tests](../../tests/midway-contact-memory.test.cjs) covered both sides, category disclosure, selection, zoom, expiry and alternate lifetimes. The five human runs remain open.

## Last deployed checks

The #152 audit verified 122 package files, 34 public resources, three saves and four profiles. All 59 targeted checks passed. Local HTTPS produced 422 matching replay frames. The four earlier solo runs belong to #150. No VPS changes were made for #153 or this document.

## Reproduce the checks

Use Node 24, Git, Chrome, Playwright and OpenSSL 3. Start in Core with clean sibling checkouts. Use [source export](../v05-pilot-release.md), [runtime verification](../l03-midway-release.md) and [browser acceptance](../l05-web-pvp.md). Use either the deployed set or the merged set above in place of historical examples. Keep scratch data outside the repositories.

For the isolated Edition 1 rehearsal set `MIDWAY_REMOTE_ORGANIZATION=1`, `MIDWAY_REMOTE_GROUPING=1`, `L05_V17=1`, `L05_FAST=1` and `L05_DEFINITION_SHA256` to the definition digest above. Point `MIDWAY_RUNTIME_DIR` at the corresponding verified package and `MIDWAY_RUNTIME_SHA256` at its verified manifest digest. Test flags belong in the isolated process. Never accelerate a human game.

Representative checks in Core include [hidden controls and right-drag measurement](../../tests/midway-disabled-controls.test.cjs), [formation scheduling](../../tests/formation-route.test.cjs), [TF commands](../../tests/midway-task-force-waypoints.test.cjs), [air and naval routes](../../tests/midway-waypoint-chart.test.cjs), [control and renewal](../../tests/midway-session-renewal.test.cjs) and [two-seat acceptance](../../tests/l05-web-pvp.cjs).
