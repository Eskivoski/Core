# Midway 1942 · Edition 1

**M42-E01 · Master 5.6.2 · 24 December 2026** · [Versioned copy](https://github.com/Eskivoski/Core/tree/master-v5.6.2/docs/master) · [PDF and Markdown](https://github.com/Eskivoski/Core/releases/tag/master-v5.6.2)

**[Play Midway](https://eskivoski.infotec.cc/) · Core `5d1615b07` · Live.** Ships can overlap during deployment. Pick a hidden ship from the fleet panel to bring it forward. When play begins, nearby ships share a counter. [See the screenshots](GAME.md#naval-deployment-and-stacks).

**Next step.** Complete four human solo games across demo and AI and one two-player game on separate networks. Keep the results separate from the automated checks.

| Question | Read first |
| --- | --- |
| What changed in 5.6.2? | [Naval deployment and stacks](GAME.md#naval-deployment-and-stacks) and [release history](HISTORY.md) |
| What is deployed? | [Version matrix, checksums and test evidence](BASELINE.md) |
| What works in demo, against AI and in PvP? | [Mode matrix and solo test plan](MODES.md) |
| What can I do in the game? | [Game and architecture](GAME.md) and [air operations](AIR-OPERATIONS.md) |
| How do we run the next game? | [Five human runs and a blank record](PLAYTEST.md) |
| Which work remains? | [Priorities and short task prompts](NEXT.md) and [67 original work items](INVENTORY.md) |
| Which behavior was approved? | [Design decisions through 7.51](RULES.md) |
| What changed and how do we collaborate? | [Change history and review cycle](HISTORY.md) |

## Start a remote session

Open `BASELINE.md` before comparing code. For a new assistant, paste the paragraph below. If repository access is unavailable, attach the English master from the release. The portable copy includes this index and nine modules. The PDF embeds all screenshots. No private directory, chat history or operator account is required to read it.

> Work on Eskivoski Games, Midway 1942 Edition 1. Reply in my language. Use English for repository changes. Read the 5.6.2 master at https://github.com/Eskivoski/Core/tree/master-v5.6.2/docs/master and its BASELINE.md and MODES.md first. Tell me the document version, deployed revision and the next open acceptance step for each mode. Compare the relevant source and tests at the pinned commits with current main and open PRs before suggesting work. Read only the module for my task. Separate shipped behavior, design decisions and evidence still needed. If a link is inaccessible, ask for the portable master. Do not invent status or make changes until I assign a task.

For a specific task append the relevant brief from `NEXT.md`. Keep the game version, documentation version and latest branch tip separate. The newest documentation commit is not evidence of deployment.
