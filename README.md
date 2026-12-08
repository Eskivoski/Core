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

Midway's map, deployment, objectives and balance live in [Library's scenario directory](https://github.com/Eskivoski/Library/tree/main/scenarios/midway-1942). Library also owns reusable unit definitions and artwork. Core owns shared rules and their execution. The Scenarios repository retains the published downloadable editions.

## Current implementation status

The active web interface lives in [interface/web](interface/web/). Run it with the [local server](server/). The separate [Midway 1942 download](https://github.com/Eskivoski/scenarios/tree/main/midway-1942) provides the published offline and server editions.
