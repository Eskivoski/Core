# Midway 1942 · Edition 1

**M42-E01 · Master 5.4.1 · 22 December 2026** · [Versioned copy](https://github.com/Eskivoski/Core/tree/master-v5.4.1/docs/master) · [Release and downloads](https://github.com/Eskivoski/Core/releases/tag/master-v5.4.1)

The laboratory runs the integrated game with vintage naval counters and formation waypoints. **Acceptance is open for demo, full play against the computer and two humans on separate networks.** Four short solo checks passed. At the 5.4.1 snapshot, remote Task Forces and fighter splits required PvP. The automated run reached minute 420 and matched 422 replay frames. The earlier ten-minute human check used an older build.

| Question | Read first |
| --- | --- |
| What changed after 5.4.1? | [PARITY lab update, candidate air orders, rendezvous and map trials](AIR-OPERATIONS.md) |
| What is deployed? | [Version matrix, checksums and test evidence](BASELINE.md) |
| What works in demo, against AI and in PvP? | [Mode matrix and solo test plan](MODES.md) |
| What can I do in the game? | [Game and architecture](GAME.md) |
| How do we run the next game? | [Two-player test and blank record](PLAYTEST.md) |
| Which work remains? | [Priorities and short task prompts](NEXT.md) and [67 original work items](INVENTORY.md) |
| Which behavior was approved? | [Design decisions through 7.51](RULES.md) |
| What changed and how do we collaborate? | [Change history and review cycle](HISTORY.md) |

## Start a remote session

Open `BASELINE.md` before comparing code. For a new assistant, paste the paragraph below. If repository access is unavailable, attach the English master from the release. The portable copy contains all eight linked modules. No private directory, chat history or operator account is required to read it.

> Work on Eskivoski Games, Midway 1942 Edition 1. Reply in my language. Use English for repository changes. Read the post-release update in AIR-OPERATIONS.md alongside the current master at https://github.com/Eskivoski/Core/tree/main/docs/master and its BASELINE.md and MODES.md first. Tell me the document version, deployed revision and the next open acceptance step for each mode. Compare the relevant source and tests at the pinned commits with current main and open PRs before suggesting work. Read only the module for my task. Separate shipped behavior, design decisions and evidence still needed. If a link is inaccessible, ask for the portable master. Do not invent status or make changes until I assign a task.

For a specific task append the relevant brief from `NEXT.md`. Keep the game version, documentation version and latest branch tip separate. The newest documentation commit is not evidence of deployment.
