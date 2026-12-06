# Eskivoski Games

Repository map for the Eskivoski Games project. The project is organized into four repositories:

| Repository | Responsibility |
| --- | --- |
| [eskivoski-games-core](https://github.com/Eskivoski/eskivoski-games-core) | Shared game engine and common in-game interface. |
| [eskivoski-website](https://github.com/Eskivoski/eskivoski-website) | Public website and its server/deployment work. |
| [eskivoski-games-library](https://github.com/eskivoski-cpu/eskivoski-games-library) | Reusable content pack: units, terrain, capabilities, rules, themes and artwork. This repository is currently under the personal account `eskivoski-cpu`; its intended home is the Eskivoski organization. |
| [scenarios](https://github.com/Eskivoski/scenarios) | All scenario-specific content, organized by scenario directory. |

## Core repository layout

- [Engine](engine/) — shared simulation, state, orders, validation, rules and saving.
- [Common interface](interface/) — shared map controls, unit panels and reports.

The engine and common interface are separate modules within this repository. A scenario should consume these shared modules instead of carrying its own copies.

## Scenario repository

All scenario work belongs in the single [scenarios repository](https://github.com/Eskivoski/scenarios), with one directory per scenario. Do not create a separate repository for a scenario.

Scenario configuration, maps, deployment, sides, objectives, reinforcements and events belong with the scenario. Shared units, terrain, capabilities, rules and themes belong in the content pack. Record the engine, interface, pack and scenario schema versions used by each playable build.

## Current implementation status

The `engine/` and `interface/` directories currently contain documentation and a prototype; they are not yet integrated production modules. The existing Midway demo, single-player and multiplayer files have been copied under `midway-1942/` in the scenarios repository, but still remain separate builds and have not yet been refactored to use the shared modules. The former per-scenario repositories remain intact until the migration is reviewed.
