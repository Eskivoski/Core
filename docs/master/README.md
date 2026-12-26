# Midway 1942 · Edition 1

**M42-E01 · Master 5.6.7 (working copy) · 25 December 2026** · [Previous snapshot 5.6.3](https://github.com/Eskivoski/Core/tree/master-v5.6.3/docs/master) · [5.6.3 PDF and Markdown](https://github.com/Eskivoski/Core/releases/tag/master-v5.6.3)

**[Laboratory](https://eskivoski.infotec.cc/)** · [Core `8ae41e0b4`](BASELINE.md) · Verified on 25 December at 12:48 UTC. The same package serves demo, full games against the computer and two-player games.

**Now live.** [Core #163](https://github.com/Eskivoski/Core/pull/163) centers visual stacks and their route lines. [Hover over a group](GAME.md#group-centers-and-mouse-previews) to see its members. An enemy preview shows only current sightings available to your side. Click and touch controls are unchanged.

**[Start the design discussion](DISCUSSION.md).** Each reviewer can copy the first prompt and start with AG.3. Use the second prompt to compare both responses. The [decision register](DECISIONS.md) covers eight questions on orders, six on combat and five other items. The proposals do not change the lab.

**Design review.** [AG](AIR-WAVES.md) reuses multi-select and opens one planning panel. [COMBAT](COMBAT.md) covers automatic escort distribution, interception and defensive penetration. The deployed game still uses its existing orders and combat rules.

**Approved design.** [AG lifetime](AIR-WAVES.md#formation-lifetime) is scenario-configurable. Midway defaults to one mission through joint withdrawal. [AG.2](RULES.md#formation-names-and-numbers) sets historical names by scenario and side for every family, including naval task forces. Numbers are never reused in the same game, side and formation type. The [future task sequence](NEXT.md#ag-and-combat) remains under review.

**Next step.** Complete four human solo games across demo and AI and one two-player game on separate networks. Keep the results separate from the automated checks.

| Question | Read first |
| --- | --- |
| What changed in 5.6.7? | [Desktop and mobile drafts](AIR-WAVES.md#one-planning-panel), [combat audit](COMBAT.md) and [independent task briefs](NEXT.md#ag-and-combat) |
| What shipped with #163? | [Group centers and mouse previews](GAME.md#group-centers-and-mouse-previews), [playtest checks](PLAYTEST.md#interface-checks) and [release history](HISTORY.md) |
| What is deployed? | [Version matrix, checksums and test evidence](BASELINE.md) |
| What works in demo, against AI and in PvP? | [Mode matrix and solo test plan](MODES.md) |
| What can I do in the game? | [Game and architecture](GAME.md) and [air operations](AIR-OPERATIONS.md) |
| How do we run the next game? | [Five human runs and a blank record](PLAYTEST.md) |
| Which work remains? | [Priorities and short task prompts](NEXT.md) and [67 original work items](INVENTORY.md) |
| Which behavior was approved? | [Design decisions through 7.51](RULES.md) |
| What changed and how do we collaborate? | [Change history and review cycle](HISTORY.md) |

## Start a remote session

For design discussion, use the [two review prompts](DISCUSSION.md) and [decision register](DECISIONS.md). For an engineering review, open `BASELINE.md` before comparing code and paste the paragraph below. If repository access is unavailable, attach the working Markdown files. The previous release is a historical reference. Share this index, its thirteen modules and the images folder for the full working copy. The linked 5.6.3 PDF predates these proposals. No private directory, chat history or operator account is required to read it.

> Work on Eskivoski Games, Midway 1942 Edition 1. Reply in my language. Use English for repository changes. Read the working master in docs/master on the supplied branch or https://github.com/Eskivoski/Core/tree/main/docs/master and its BASELINE.md and MODES.md first. Tell me the document version, deployed revision, merged changes awaiting deployment and the next open acceptance step for each mode. Compare the relevant source and tests at the pinned commits with current main and open PRs before suggesting work. Read only the module for my task. Separate shipped behavior, design decisions and evidence still needed. If a link is inaccessible, ask for the portable master. Do not invent status or make changes until I assign a task.

For a specific task append the relevant brief from `NEXT.md`. Keep the game version, documentation version and latest branch tip separate. The newest documentation commit is not evidence of deployment.
