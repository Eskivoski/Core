# Midway 1942 · Edition 1

**Master 5.6.1 draft · 23 December 2026** · [Hidden map controls and screenshots](GAME.md#hidden-map-controls) · Local only. Right-drag measurement remains available.

**Deployed baseline · M42-E01 · Master 5.6 · 22 December 2026** · [Versioned copy](https://github.com/Eskivoski/Core/tree/master-v5.6/docs/master) · [Release and downloads](https://github.com/Eskivoski/Core/releases/tag/master-v5.6)

**Play the 5.6 baseline of [Midway](https://eskivoski.infotec.cc/) on Core `e55304254`.** Restore historical starts, distinguish aircraft clusters from ordered waves and inspect the optional historical inset. Confirmed navigation meetings stay fixed. Reuniting parts 1 and 2 leaves part 3 unchanged.

**Next step.** Run the five human checks on this release. The automated sessions passed for both solo modes and both sides, plus two-player play. Record human results separately.

| Question | Read first |
| --- | --- |
| What changed in 5.6? | [Release history](HISTORY.md) and [air orders and rendezvous](AIR-OPERATIONS.md) |
| What is deployed? | [Version matrix, checksums and test evidence](BASELINE.md) |
| What works in demo, against AI and in PvP? | [Mode matrix and solo test plan](MODES.md) |
| What can I do in the game? | [Game and architecture](GAME.md) |
| How do we run the next game? | [Five human runs and a blank record](PLAYTEST.md) |
| Which work remains? | [Priorities and short task prompts](NEXT.md) and [67 original work items](INVENTORY.md) |
| Which behavior was approved? | [Design decisions through 7.51](RULES.md) |
| What changed and how do we collaborate? | [Change history and review cycle](HISTORY.md) |

## Start a remote session

Open `BASELINE.md` before comparing code. For a new assistant, paste the paragraph below. If repository access is unavailable, attach the English master from the release. The portable copy contains all nine linked modules. No private directory, chat history or operator account is required to read it.

> Work on Eskivoski Games, Midway 1942 Edition 1. Reply in my language. Use English for repository changes. Read the current master at https://github.com/Eskivoski/Core/tree/main/docs/master and its BASELINE.md and MODES.md first. Tell me the document version, deployed revision and the next open acceptance step for each mode. Compare the relevant source and tests at the pinned commits with current main and open PRs before suggesting work. Read only the module for my task. Separate shipped behavior, design decisions and evidence still needed. If a link is inaccessible, ask for the portable master. Do not invent status or make changes until I assign a task.

For a specific task append the relevant brief from `NEXT.md`. Keep the game version, documentation version and latest branch tip separate. The newest documentation commit is not evidence of deployment.
