# Eskivoski Games Core

The shared game engine and common in-game interface live together in this repository as two modules.

## Four-repository structure

| Repository | Responsibility |
| --- | --- |
| **eskivoski-games-core** | Shared game engine and common in-game interface. |
| [eskivoski-website](https://github.com/Eskivoski/eskivoski-website) | Website, its server and deployment work. |
| [eskivoski-games-library](https://github.com/Eskivoski/eskivoski-games-library) | Reusable content pack: units, terrain, capabilities, rules, themes and artwork. |
| [scenarios](https://github.com/Eskivoski/scenarios) | All scenario-specific content, organized by scenario directory. |

## Core repository layout

- [Engine](engine/) — shared simulation, state, orders, validation, rules and saving.
- [Common interface](interface/) — shared map controls, unit panels and reports.

The engine and common interface are separate modules in this repository. Scenarios should consume these shared modules instead of carrying their own copies.

## Boundaries

Scenario-specific maps, deployment, sides, objectives, reinforcements and events belong in the [scenarios repository](https://github.com/Eskivoski/scenarios). Reusable units, terrain, capabilities, rules and themes belong in the content pack.

## Current implementation status

The `engine/` and `interface/` directories currently contain documentation and a prototype; they are not yet integrated production modules. Midway's demo, single-player and multiplayer builds are now consolidated under [midway-1942](https://github.com/Eskivoski/scenarios/tree/main/midway-1942) as separate builds. They have not yet been refactored to consume the shared engine, interface and library modules. The archived source and scenario scaffold repositories remain as rollback copies.
