# How Core reads scenario maps (M06)

Both historical scenarios supply a local map alongside their deployment, balance and objectives. The existing v1 loader and rules adapters handle the published inputs. The [characterization tests](../tests/m06-scenario-maps.test.cjs) exercise this path without changing any runtime code or Library files.

## From the manifest to a room

1. [The catalog](../server/scenario-catalog.cjs) selects a Library root and scenario ID. [The loader](../server/scenario-content.cjs) reads `scenarios/<id>/scenario.json` and passes the validated ID, ruleset and rules version to [the adapter selector](../server/scenario-adapters.cjs). The historical air and circuit pilots require explicit server opt-ins. The map cannot select an adapter.
2. The loader follows `manifest.map.file` relative to the scenario folder. It checks the reference syntax, resolved path inside Library, unique scenario-scoped ID, matching asset ID and schema version 1. It also resolves unit types, overrides, artwork and historical counters using the selected content adapter.
3. One presentation check occurs early. Any map declaring `chart` must pass [the chart validator](../server/map-chart.cjs) at load time. Among the current inputs only Midway declares it. Moving this check to simulation creation would change when direct loader callers reject malformed charts. No current map requires an alternative interpretation of that key.
4. The catalog calls the selected adapter's `createSimulation` with the resolved scenario. Each adapter validates its own map shape and deployment relationships before play. Swapping the two map bodies while retaining their local IDs fails here.
5. [The room format](../server/room-format.cjs) fingerprints the resolved data including the manifest and the complete map. Sorting object keys makes whitespace and key order immaterial. Array order, the manifest's file reference and even a chart spacing change can affect the hash. A versioned room needs its exact definition and a valid state and history. Keep older Library roots available through `previousLibraries`. [Unversioned Midway recovery](../server/adapters/midway-1942/recovery.cjs) separately requires IC 004 compatibility.

## Midway

[Content validation](../server/adapters/midway-1942/content.cjs) checks positive dimensions, the anchor inside the plane and both deployment zones. [Simulation setup](../server/adapters/midway-1942/simulation.cjs) checks both rosters and their bases. It converts zone angles from degrees to radians and passes dimensions, anchor and zones to the [engine](../engine/modules/aeronaval/midway-engine.js). It adds the optional chart to the client configuration after constructing the engine.

- The anchor is the center of the sectors. A fixed unit uses its own deployment coordinates. They coincide for the published island, but editing the anchor alone leaves that unit in place. Keep the two inputs aligned when the scenario requires it.
- A sector placement uses `axis + (2 × fraction − 1) × half` and the selected full or demo range. X increases to the right and Y down. The engine checks the plane and the permitted angular and radial bounds for manual deployment. Route points must stay inside the plane.
- Distances are Euclidean in nautical miles. The test moves the zone axis to 12° with a half angle of 30°. Yorktown's fraction of 0.3 then places it due east, 90 NM from the anchor in full play and 75 NM in the demo. After manual deployment, a 24-knot override moves it 0.1 NM in one quarter-minute tick. The chart projection and screen zoom do not enter this calculation.

## Battle of Britain and the circuit

[Historical air content](../server/adapters/historical-air/content.cjs) checks distinct IDs within each list, labels, latitude and longitude ranges, base sides and the relationship between each deployed group, its base, type and counter. [The simulation](../server/adapters/historical-air/simulation.cjs) exposes sectors to both seats, filters bases and units by seat and offers actions only to the active player. An unresolved choice stays private. Equal sector IDs award the round to the RAF, different IDs to the Luftwaffe. Objectives set the round count and balance sets points per round. Moving a coordinate alone leaves the scoring rule intact.

The [circuit fixture](../server/adapters/air-navigation/content.cjs) checks a route against its own beacons. It needs neither historical map shape. This provides a third check on the separation between shared references and family rules.

## Reproduce

Use Node 24 and a trusted export of [Library 6ab9810](https://github.com/Eskivoski/Library/tree/6ab9810c555171619bfdcbc914edb0526456d0c6). Run from Core with the circuit fixture included. The test reuses the E11 copy helper and reference hashes. Unset `E11_LIBRARY_DIR` and `M04_LIBRARY_DIR` if they point elsewhere.

```powershell
$env:LIBRARY_DIR = (Resolve-Path ../Library).Path
node --test tests/m06-scenario-maps.test.cjs
```

The tests make private temporary copies for edits. They check all three baseline fingerprints, local reference changes, valid and incompatible v1 variations, and serialized rooms across catalog reloads with and without archived definitions. The Midway room is in setup and the air room is mid-round. [Map revision tests](../tests/map-revisions.cjs) separately exercise live play and replay with a browser.

For future work, start with the actual scenario and the adapter selected by its rules. Review the shared reference checks only if the existing path cannot express a concrete requirement. The builder's output and any additional rules remain open.
