# Eskivoski Games Core

The shared game engine and common in-game interface live together in this repository as two modules.

## Four-repository structure

| Repository | Responsibility |
| --- | --- |
| **eskivoski-games-core** | Shared game engine and common in-game interface. |
| [eskivoski-website](https://github.com/Eskivoski/eskivoski-website) | Website, its server and deployment work. |
| [eskivoski-games-library](https://github.com/eskivoski-cpu/eskivoski-games-library) | Reusable content pack: units, terrain, capabilities, rules, themes and artwork. It is currently in the personal account `eskivoski-cpu`; its intended home is the Eskivoski organization. |
| [scenarios](https://github.com/Eskivoski/scenarios) | All scenario-specific content, organized by scenario directory. |

## Core repository layout

- [Engine](engine/) — shared simulation, state, orders, validation, rules and saving.
- [Common interface](interface/) — shared map controls, unit panels and reports.

The engine and common interface are separate modules in this repository. Scenarios should consume these shared modules instead of carrying their own copies.

## Boundaries

Scenario-specific maps, deployment, sides, objectives, reinforcements and events belong in the [scenarios repository](https://github.com/Eskivoski/scenarios). Reusable units, terrain, capabilities, rules and themes belong in the content pack.

## Current implementation status

The `engine/` and `interface/` directories currently contain documentation and a prototype; they are not yet integrated production modules. Midway remains in its archived source repository and has not yet been migrated to `scenarios/` or refactored to consume the shared modules. The other scenario repositories are archived rollback copies.
