# Shared in-game interface

The [web interface](web/) contains the active map controls, unit panels, orders and reports. It displays the authorized game view and sends commands to the Core server. Start the server using the [pilot instructions](../server/README.md).

## Optional chart in map.json

The room's `MidwayUnitConfiguration.map.chart` comes from its own Library revision.
The same canvas renderer runs during play and replay. Omit `chart` for the common
frame, including on earlier Midway releases. A present descriptor must pass
[validation](../server/map-chart.cjs) before the server listens. All fields are
public in the lobby preview. Use only the following JSON fields.

| Field | Chart schema v1 |
|---|---|
| `schemaVersion`, `projection`, `units`, `radius` | `1`, `"spherical-azimuthal-equidistant"`, `"NM"`, sphere radius in nautical miles (3400–3500). |
| `origin` | `latitude` and `longitude` in degrees, north and east positive. Longitude ranges from −180 to 180. The farthest map corner must be within 10° of the centre and the enclosing cap within 80° of the equator. |
| `label` | Plain place name at the existing map anchor, 1–40 characters. |
| `graticule` | 1–12 strictly increasing integer `stepsMinutes` (5–600 arcminutes) and target `minSpacingPx` (48–256 CSS pixels). |
| `illustration` | `kind` must be `"schematic"`. At a combined width of `minWidthPx` (1–512 CSS pixels), draw 1–32 `outlines` in array order. Each has a `surface` of `reef`, `lagoon` or `land` and 3–128 `points` forming a nonzero area. |

Supply at least one of the last two layers. Each point is an in-bounds `[east, south]`
offset in nautical miles from the map's plane anchor. The viewport and distance
tool continue to use game coordinates. Only Core chooses colours and canvas operations.

The existing T03 fingerprint includes this data. Install Core first, then retain
the previous complete Library roots under [previousLibraries](../server/README.md#optional-room-catalog)
when activating a new map. For the Midway transition run `node --test tests/map-revisions.cjs`
from Core with `LIBRARY_DIR` at Library `e908087`, `M04_LIBRARY_DIR` at the candidate,
`MIDWAY_LEGACY_SERVER` at IC 004's server, Playwright available and `CHROME_BIN` set.
