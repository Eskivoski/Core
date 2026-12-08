# Eskivoski Games Core

The shared game engine and common in-game interface live together in this repository as two modules.

## Repository structure

| Repository | Responsibility |
| --- | --- |
| **Core** | Shared game engine and common in-game interface. |
| [Website](https://github.com/Eskivoski/Website) | Website, its server and deployment work. |
| [Library](https://github.com/Eskivoski/Library) | Reusable content pack: units, terrain, capabilities, rules, themes and artwork. |
| [scenarios](https://github.com/Eskivoski/scenarios) | Published scenario packages and previous scenario sources. |
| [Branding](https://github.com/Eskivoski/Branding) | Official Eskivoski Games brand assets. |

## Core repository layout

- [Engine](engine/) — shared simulation, state, orders, validation, rules and saving.
- [Common interface](interface/) — shared map controls, unit panels and reports.

The engine and common interface are separate modules in this repository. Scenarios should consume these shared modules instead of carrying their own copies.

The [Midway authorization pilot](server/) loads its scenario and units from Library. It uses a local test identity and entitlement store for demo, AI and multiplayer access.

## Boundaries

Scenario-specific maps, deployment, sides, objectives, reinforcements and events belong in the [scenarios repository](https://github.com/Eskivoski/scenarios). Reusable units, terrain, capabilities, rules and themes belong in the content pack.

## Current implementation status

The [Midway 1942 download](https://github.com/Eskivoski/scenarios/tree/main/midway-1942) includes a server edition built from the aeronaval engine and the Library unit definitions. The interface prototype is available in [interface/prototypes](interface/prototypes/).
