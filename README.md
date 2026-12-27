# Eskivoski Games Core

Use [Coordination](https://github.com/Eskivoski/Coordination) to ask questions, report bugs, and track development tasks.

[Master 5.6.7 (working copy)](https://github.com/Eskivoski/Core/tree/main/docs/master) · [Previous snapshot 5.6.3](https://github.com/Eskivoski/Core/tree/master-v5.6.3/docs/master) · [Playtest](https://github.com/Eskivoski/Core/blob/main/docs/master/PLAYTEST.md)

**[Start the Midway design discussion](docs/master/DISCUSSION.md)** · Copy the review prompt, compare both responses and check the [open decisions](docs/master/DECISIONS.md).

The shared game engine and common in-game interface live together in this repository as two modules.

## Repository structure

| Repository | Responsibility |
| --- | --- |
| **Core** | Shared game engine and common in-game interface. |
| [Website](https://github.com/Eskivoski/Website) | Website, its server and deployment work. |
| [Library](https://github.com/Eskivoski/Library) | Reusable content pack: units, terrain, capabilities, rules, themes and artwork. |
| [Midway scenario](https://github.com/Eskivoski/Library/tree/main/scenarios/midway-1942) | Versioned map, starting forces, objectives and balance for Edition 1. |
| [Branding](https://github.com/Eskivoski/Branding) | Official Eskivoski Games brand assets. |

## Core repository layout

- [Engine](engine/) — shared simulation, state, orders, validation, rules and saving.
- [Common interface](interface/) — shared map controls, unit panels and reports.

The engine and common interface are separate modules in this repository. Scenarios should consume these shared modules instead of carrying their own copies.

The [Midway authorization pilot](server/) loads its scenario and units from Library. It uses a local test identity and entitlement store for demo, AI and multiplayer access.

## Boundaries

Midway's map, deployment, objectives and balance live in [Library's scenario directory](https://github.com/Eskivoski/Library/tree/main/scenarios/midway-1942). Library also owns reusable unit definitions and artwork. Core owns shared rules and their execution.

## Current implementation status

The active web interface lives in [interface/web](interface/web/). Run it with the [local server](server/).

For **Midway 1942 · Edition 1**, use the [release matrix](docs/master/BASELINE.md) to identify the three deployed commits. The [master](docs/master/README.md) records capabilities, design decisions, tests and open work. Documentation commits may be newer than the running game. Full acceptance remains open for demo, computer play and two human players.
