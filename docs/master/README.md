# Midway 1942 · Edition 1

**M42-E01 · Master 5.6.4 (working copy) · 25 December 2026** · [Previous snapshot 5.6.3](https://github.com/Eskivoski/Core/tree/master-v5.6.3/docs/master) · [5.6.3 PDF and Markdown](https://github.com/Eskivoski/Core/releases/tag/master-v5.6.3)

**[Laboratory](https://eskivoski.infotec.cc/)** · Verified on 25 December at 00:58 UTC with [Core #155](https://github.com/Eskivoski/Core/pull/155). Midway includes [46 px off-map counters](GAME.md#off-map-counters) and the [contact display](GAME.md#enemy-contacts).

**Merged, awaiting deployment** · [Core #156](https://github.com/Eskivoski/Core/pull/156) introduces [compact game and map headers](GAME.md#compact-headers). The lab still uses the earlier controls.

**Next step.** Complete four human solo games across demo and AI and one two-player game on separate networks. Keep the results separate from the automated checks.

| Question | Read first |
| --- | --- |
| What changed in 5.6.4? | [Off-map counters](GAME.md#off-map-counters), [compact headers](GAME.md#compact-headers) and [release history](HISTORY.md) |
| What is deployed? | [Version matrix, checksums and test evidence](BASELINE.md) |
| What works in demo, against AI and in PvP? | [Mode matrix and solo test plan](MODES.md) |
| What can I do in the game? | [Game and architecture](GAME.md) and [air operations](AIR-OPERATIONS.md) |
| How do we run the next game? | [Five human runs and a blank record](PLAYTEST.md) |
| Which work remains? | [Priorities and short task prompts](NEXT.md) and [67 original work items](INVENTORY.md) |
| Which behavior was approved? | [Design decisions through 7.51](RULES.md) |
| What changed and how do we collaborate? | [Change history and review cycle](HISTORY.md) |

## Start a remote session

Open `BASELINE.md` before comparing code. For a new assistant, paste the paragraph below. If repository access is unavailable, attach the working Markdown files. The previous release is a historical reference. The portable copy includes this index and nine modules. The PDF embeds all screenshots. No private directory, chat history or operator account is required to read it.

> Work on Eskivoski Games, Midway 1942 Edition 1. Reply in my language. Use English for repository changes. Read the working master in docs/master on the supplied branch or https://github.com/Eskivoski/Core/tree/main/docs/master and its BASELINE.md and MODES.md first. Tell me the document version, deployed revision, merged changes awaiting deployment and the next open acceptance step for each mode. Compare the relevant source and tests at the pinned commits with current main and open PRs before suggesting work. Read only the module for my task. Separate shipped behavior, design decisions and evidence still needed. If a link is inaccessible, ask for the portable master. Do not invent status or make changes until I assign a task.

For a specific task append the relevant brief from `NEXT.md`. Keep the game version, documentation version and latest branch tip separate. The newest documentation commit is not evidence of deployment.
