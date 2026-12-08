# Eskivoski Games Core

The shared game engine and common in-game interface live together in this repository as two modules.

## Four-repository structure

| Repository | Responsibility |
| --- | --- |
| **Core** | Shared game engine and common in-game interface. |
| [Website](https://github.com/Eskivoski/Website) | Website, its server and deployment work. |
| [Library](https://github.com/Eskivoski/Library) | Reusable content pack: units, terrain, capabilities, rules, themes and artwork. |
| [scenarios](https://github.com/Eskivoski/scenarios) | All scenario-specific content, organized by scenario directory. |

## Core repository layout

- [Engine](engine/) — shared simulation, state, orders, validation, rules and saving.
- [Common interface](interface/) — shared map controls, unit panels and reports.

The engine and common interface are separate modules in this repository. Scenarios should consume these shared modules instead of carrying their own copies.

## Boundaries

Scenario-specific maps, deployment, sides, objectives, reinforcements and events belong in the [scenarios repository](https://github.com/Eskivoski/scenarios). Reusable units, terrain, capabilities, rules and themes belong in the content pack.

## Current implementation status

The [Midway 1942 download](https://github.com/Eskivoski/scenarios/tree/main/midway-1942) includes a server edition built from the aeronaval engine and the Library unit definitions. The interface prototype is available in [interface/prototypes](interface/prototypes/).
