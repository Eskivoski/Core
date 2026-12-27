# Version history and review cycle

| Document | Scope | How to use it |
| --- | --- | --- |
| 5.1 | Earlier 67-card plan, design sketches and task dependencies | Historical reference |
| 5.2 | Integration of scenario data, compatibility, flight, missions and web | Engineering history |
| 5.3 | Edition 1 naming and the two-person acceptance plan | Superseded deployment status |
| 5.4 | Audited lab snapshot, 135 checks and pending work | Detailed local design archive |
| 5.4.1 | English collaboration edition, demo, AI and PvP checks, 67-card register, rule digest, version pins and portable handover | Archived [5.4.1 release](https://github.com/Eskivoski/Core/releases/tag/master-v5.4.1) |
| 5.5 | PARITY, plotted attacks, Kate load and reports | Previous deployment |
| 5.6 | Historical setup, fixed navigation meetings, air clusters, chart inset and stable part numbers | Previous baseline after the icon experiment was reverted. |
| 5.6.1 | [Core #148](https://github.com/Eskivoski/Core/pull/148) hides ten buttons. Right-drag measurement remains available. | Controls retained in 5.6.2. |
| 5.6.2 | [Core #150](https://github.com/Eskivoski/Core/pull/150) allows overlap during deployment. Naval stacks start in play. | Superseded by #152 in the lab. |
| 5.6.3 | [Core #152](https://github.com/Eskivoski/Core/pull/152) fixes symbol sizes. [Core #153](https://github.com/Eskivoski/Core/pull/153) and [Library #36](https://github.com/Eskivoski/Library/pull/36) update contacts and navigation. | The snapshot predates the #153 deployment. |
| 5.6.4 | [#155 panel counters](GAME.md#off-map-counters), [#156 compact headers](GAME.md#compact-headers) and [#158 smooth aircraft finish](https://github.com/Eskivoski/Core/pull/158). | #156 and #158 shipped together on 25 December 2026 as `a24709122`. |
| 5.6.5 | [Core #163](https://github.com/Eskivoski/Core/pull/163) centers visual stacks and drawn route origins and adds [mouse previews](GAME.md#group-centers-and-mouse-previews). | [Verified deployment](BASELINE.md#last-deployed-checks) on 25 December 2026 at 12:48 UTC. Human acceptance remains open. |
| 5.6.6 | [Attack Group](AIR-WAVES.md) records the chosen button label, the approved direction for automatic escort distribution, a reproducible interception ordering issue and proposed screens for review. | Documentation only. The lab remains on Core `8ae41e0b4`. |
| 5.6.7 working copy | [AG](AIR-WAVES.md) uses one draft from multi-select. [COMBAT](COMBAT.md) has a separate work plan. The [decision register](DECISIONS.md) distinguishes approved lifetime and naming rules from 14 open design questions and five related items. | Design review only. No deployment. |

The portable edition consolidates the operative decisions and priorities. The original Spanish working records, historical sketches and raw test logs remain outside the public repositories. This is a curated working edition, not a verbatim translation of the historical annexes. The new documentation does not change the simulation, rules, saved games or lab.

## Standalone Midway prototype

**27 December 2026.** [Midway Dec 27 v.06](https://github.com/Eskivoski/Library/blob/405885c00653ccc8b2c5753f54867a533c16e97e/scenarios/midway-1942/Midway%20Dec%2027%20v.06.html) was archived in the Library scenario directory. Compared with v.05, the prototype resolves ship anti-aircraft fire once per attack wave and target and distributes the resulting losses across eligible attackers. Nearby friendly cruisers contribute to the ship target's calculation. The HTML still displays the older `Midway Dec 24-12 v.02` title.

The archived file matches the supplied HTML. SHA-256 `016435721fa182b93c407fc61e75d2870295d5b38ca5b684a4d651f8eb6f0705`. The change was checked in source. **Automated browser playtest passed on 27 December 2026.** In Chrome, two Enterprise SBD groups of 13 attacked Akagi together. A temporary test copy exposed the engine's destination function. Each trial started a game and placed both groups in range with a live sighting at the same simulation time. The test covered the strike phase only.

| Cruiser positions from Akagi | Trials | Aircraft lost | Mean per wave |
| --- | ---: | ---: | ---: |
| Tone 8.01 nm, Chikuma 20 nm | 500 | 1,645 | 3.290 |
| Tone 8 nm, Chikuma 20 nm | 500 | 1,811 | 3.622 |
| Tone 7 nm, Chikuma 8 nm | 500 | 1,978 | 3.956 |

For each setup, reset the game RNG to seeds 1–500 immediately before the strike. All 1,500 waves matched the expected randomized loss roll for 26 × 0.12 + 0.20 + 0.32 per defending cruiser within 8 nm, inclusive. Both groups completed their attacks. Each wave produced one AA record. Group and element counts agreed, and the second attack deducted no further AA losses. With seed 1 and two cruisers, the groups lost one and four aircraft respectively.

 See the [release matrix](BASELINE.md) for the deployed laboratory build.

## Public checkpoints

- The archived 5.7 icon experiment was reverted by [Core #147](https://github.com/Eskivoski/Core/pull/147), [Library #33](https://github.com/Eskivoski/Library/pull/33) and [Website #39](https://github.com/Eskivoski/Website/pull/39). Use the [release matrix](BASELINE.md) for the deployed controls, naval counters and aircraft icons.

- [Core #138](https://github.com/Eskivoski/Core/pull/138) restored starting positions. [#139](https://github.com/Eskivoski/Core/pull/139) fixed appointments. [#140](https://github.com/Eskivoski/Core/pull/140) grouped visible aircraft. [#141](https://github.com/Eskivoski/Core/pull/141) finished optional air counters.
- [Core #142](https://github.com/Eskivoski/Core/pull/142) and [Library #29](https://github.com/Eskivoski/Library/pull/29) supplied the inset. [Core #143](https://github.com/Eskivoski/Core/pull/143) preserved part numbers and updated regression tests.
- [Core #135](https://github.com/Eskivoski/Core/pull/135) enabled authenticated solo organization. The intermediate PARITY lab used Core `afe73e2dd`. [Core #136](https://github.com/Eskivoski/Core/pull/136) added air orders and report location. See [the verified package](BASELINE.md) for all three repository pins.

- [Core #130](https://github.com/Eskivoski/Core/pull/130) added the naval counter finish. [Core #131](https://github.com/Eskivoski/Core/pull/131) and [#132](https://github.com/Eskivoski/Core/pull/132) were integrated by [#133](https://github.com/Eskivoski/Core/pull/133). Earlier map, grouping and representative changes came through [#126](https://github.com/Eskivoski/Core/pull/126), [#127](https://github.com/Eskivoski/Core/pull/127) and [#128](https://github.com/Eskivoski/Core/pull/128).
- [Library #26](https://github.com/Eskivoski/Library/pull/26) activated the Edition 1 definition. [Website #34](https://github.com/Eskivoski/Website/pull/34) addressed access following failed sign-out. See [the verified three-commit set](BASELINE.md).

## Version policy

Keep M42-E01 for presentation, fixes and compatible iterations. Reserve M42-E02 for an approved new playable baseline. Give each verified deployment a fresh shared tag using edition, UTC date and sequence. A documentation tag identifies a snapshot of this master. Never move an existing tag. Record a new deployment only after checking the actual served build. Keep previous definitions for any saves that require them.

## Collaboration

1. Assign one owner and a short brief per task. Check the pinned version, current branches, open PRs and existing tests first. If the behavior already works, report evidence and stop.
2. Use an isolated branch per repository. Keep source, comments, commits and PRs in English. Preserve translations, historical names and stable IDs. Do not commit credentials, private test records or deployment data.
3. For local-only work, stop at a tested local commit. Once publication is authorized, the task owner opens or updates the PR. The central reviewer inspects the exact head, pending comments, checks and dependencies. Test the combined tree for overlapping changes. Send any issue back with reproduction and expected behavior.
4. Recheck heads and base before merging. Verify the resulting tree. Merge and deployment are separate actions. Refresh the master at batch close with the date, version pins, validation method, limitations and next owner.

[Return to the master](README.md) · M42-E01 · Master 5.6.7 (working copy) · 25 December 2026
