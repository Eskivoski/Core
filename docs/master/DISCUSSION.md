# Midway 1942 · Design discussion

M42-E01 · Master 5.6.7 · [Decision register at the start of this review](https://github.com/Eskivoski/Core/blob/bf0efb38f1699c429b30021e6b876a484b152ad8/docs/master/DECISIONS.md) · [Current master](README.md)

**Goal for the two reviewers.** Agree on what each player should be able to order and what the game should do when the plan breaks down. Come back with a short list of differences, a playable first version and the tests needed to resolve uncertain outcomes. A reviewer's preference is a proposal until both reviewers explicitly confirm it.

## Start here

Each reviewer can paste this prompt into a separate chat. Use the same [register](DECISIONS.md) for both reviews. If GitHub access fails, attach this file and `DECISIONS.md` together. The game, a VPS login and repository write access are unnecessary.

```text
Help me review Midway 1942 Edition 1, Master 5.6.7. Reply in my language. Use these two files or their attached copies:
https://github.com/Eskivoski/Core/blob/main/docs/master/DISCUSSION.md
https://github.com/Eskivoski/Core/blob/bf0efb38f1699c429b30021e6b876a484b152ad8/docs/master/DECISIONS.md
If you cannot read them, ask for the two files. Do not invent their contents.
Discuss the design only. Do not edit, publish, implement or deploy anything.
Start with AG.3 and the Akagi case. Give me the situation, the possible choices and one gameplay trade-off. Ask one question and wait. Let me form my view before revealing the register's recommendation. If I ask for advice, give it.
After I answer, compare my choice with the recommendation. Test it against one counterexample, record my words and continue in the guide's order. Allow a custom answer, deferral or a request for evidence. Do not silently fill missing defaults. Leave unreviewed items open.
When I say "summary" or stop, return the handoff table, unresolved disagreements and the next unanswered question. Separate current behavior, approved design and my suggestions. Never treat my opinion as joint approval.
```

## What both reviewers can assume

- **Already in the game.** Multi-select, quick attacks with escorts, and navigation with a fixed meeting exist. In a plotted attack the first point is a turn. In a navigation wave it is the meeting. The proposed unified AG panel has yet to ship. See [current orders](AIR-OPERATIONS.md#which-waypoint-does-what).
- **Agreed direction.** The player explicitly forms an AG from multi-select. An overlapping map stack has no command authority. Keep one private draft and one confirmation. Midway defaults to temporary groups. Historical names depend on scenario and side. Numbers are never reused for the same side and formation type in one game. The sample short forms still need historical verification.
- **Operational limits.** The first confirmed appointment stays fixed. If the mission is feasible, the participants present can leave at the slowest participating cruise speed. A risky return alone warrants a warning. Without a withdrawal route, separate back at the original meeting. Otherwise separate at the final withdrawal waypoint. An active two-player game keeps running while someone plans.
- **Open work.** Automatic escort allocation is agreed. How to allocate and how to measure results remain open. The [combat audit](COMBAT.md) records the current sensitivity to element order. No new probability has been approved.

## Round 1 · What should a player be able to order?

Start with these eight decisions. The following are hypothetical play situations. Use the [exact choices](DECISIONS.md#orders-and-membership) and the [panel studies](AIR-WAVES.md#one-planning-panel) if needed. The design should work for either side in demo, against the computer and in two-player games.

| Ref | Situation to put to the reviewer | What the answer must clarify |
| --- | --- | --- |
| AG.3 | A Zero from Akagi is on patrol, a Val is ready and a Kate is rearming. Can all three accept one new plan? | Eligible states, the Midway default and what happens to the patrol. A delayed departure cannot silently move the meeting. |
| AG.4 | At Yorktown, the player selects two previously split sections from the same squadron. | Whether the pair qualifies. Keep each aircraft unique. Selecting sections is separate from transferring aircraft in flight. |
| AG.5 | A player changes the objective from the island to a ship. One Kate is airborne, another is on deck. | Which choices the game suggests, which the player must confirm, and how to explain a load that cannot change. |
| AG.6 | The last usable report expires while the player edits the plan. | What stays in the draft and what can be confirmed. An estimated search area requires an explicit supported order. Never disclose a hidden ship position. |
| AG.7 | Dive-bombers and torpedo aircraft depart together but approach differently. | Which event the game promises to synchronize and which times are estimates. |
| AG.8 | The delayed Kate reaches the meeting after departure under radio silence. | What its crew can know, whether it tries to catch up and what it does if it cannot. |
| AG.9 | Only bombers are at the meeting. In one case the escort is late. In another it is confirmed lost. | Rule 7.14 retires a player formation with one permanent survivor. Decide what individual order survives. Temporary absence alone leaves the identity intact. |
| AG.10 | An aircraft needs to leave before the planned withdrawal departure. | Who sets the time, when it may change and how fuel takes precedence. Distinguish the post-strike meeting from the point of release. |

**Cross-check the plan.** Replay the same decisions with a single US carrier. Can a player launch a viable unescorted strike, cancel without losing previous orders, and understand why an unavailable member cannot join? Keep the quick attack useful. Record which decisions require an extra click and which can be handled by defaults.

## Round 2 · What should the game resolve?

Review COMBAT independently. [The options](DECISIONS.md#interception-and-defensive-penetration) separate the desired outcome from the method. A useful answer may be a test rather than a new rule.

| Ref | Question | Useful evidence |
| --- | --- | --- |
| COMBAT.1 | Akagi can cover either attacker. Kaga can reach only the Val. Should both attackers receive cover even if the nearer escort would otherwise be chosen first? | Reverse the two escorts in the input. Compare both sides and preserve ongoing engagements. |
| COMBAT.2 | Two interceptors reach the same flight element at once. How many engagements can that element sustain? | Compare two targets and a later second engagement. A group can contain several elements. |
| COMBAT.3 | Should 24 aircraft have different odds solely because a player divides them into two groups of 12? | Hold aircraft, load, time and geometry constant. Then vary timing and bearing independently. |
| COMBAT.4 | Should speed influence losses again after it has already affected interception? | Separate reaching the attacker from the losses once engaged. Compare matched encounters before choosing a coefficient. |
| COMBAT.5 | Twelve attackers commit, nine release weapons, two hit. What should the report count? | Specify numerator, denominator, aborts, diversions and repeated passes. Nine out of twelve is an observed release rate, separate from hits or future odds. |
| COMBAT.6 | Which results could each commander actually know? | Compare an internal test log with each side's report. A map contact's percentage indicates report freshness. |

**Suggested first scope for discussion.** Settle the priority and engagement limits first. Collect evidence on defensive saturation and speed. Define a measurement before deciding where to display it. AG can be reviewed using today's combat rules. A new combat formula can wait for evidence.

## Round 3 · What can wait?

Keep the [five other items](DECISIONS.md#other-open-items-in-the-master) independent. For each, return a position or a reason to defer it. Mark it as blocking only if a concrete player action depends on it.

| Register item | Alternatives to discuss | Short comparison |
| --- | --- | --- |
| TIEMPO | Use a binding mission deadline only where the scenario supplies it, or defer the countdown. If enabled, specify the expiry action. | Contrast an actual deadline with a meeting estimate. |
| PARTES | Keep existing sections selectable, or additionally allow in-flight transfers once coordination and aircraft state can be preserved. | Reconcile individual aircraft, fuel and loads before and after the transfer. |
| Recovery | Reset to cruise after landing or preserve the previous setting. | Fly two consecutive sorties with identical orders. |
| Carrier capacity | Keep the current capacity check or separate physical aircraft, organization slots and simultaneous preparations. | Divide a squadron without changing the aircraft count. Check whether a valid launch becomes impossible. |
| Japanese reserve | Retain the current opening or test a different AI reserve. | Compare paired openings and player feedback before altering balance. |

## Handoff

Use one row per item discussed. Copy the reference labels exactly. Use **proposal**, **needs evidence**, **defer** or **open**. Leave unanswered items open. When a scenario chooses the rule, record the scenario policy and the concrete Midway default separately. A difference in either matters.

| Ref | Reviewer | Status | Option or own wording | Midway default | Reason or exception | Observable check |
| --- | --- | --- | --- | --- | --- | --- |
| AG.3 | | Open | | | | |
| COMBAT.1 | | Open | | | | |

For a short session, list the remaining references together and record where to resume. Keep a custom answer even when it nearly matches a letter. The reviewers can exchange their summaries without sharing private chat histories.

### Compare both reviews

Paste this into a chat with the two labeled summaries. It is also suitable for a joint meeting.

```text
Compare the two Midway reviews below by exact reference. Use the Master 5.6.7 decision register as the glossary. Treat register recommendations as a separate source, never as either person's vote.
Group results into matching proposals, differences, evidence needed and unanswered items. Split scope disagreements from different Midway defaults. For each difference, give one concrete situation where the two choices change what a player sees or can do. Suggest the smallest check that could settle it.
Return a proposed first playable scope, what can wait, and one question for the next discussion. Preserve uncertainty. Do not declare approval, change files or start tasks.
Reviewer 1
[paste first summary]
Reviewer 2
[paste second summary]
```

**After the conversation.** When both reviewers explicitly endorse a rule, record the chosen behavior, Midway default, exceptions and check against its reference. Keep unresolved items in the register. Use [the work briefs](NEXT.md#ag-and-combat) only after development is separately authorized. Design sign-off, human acceptance and deployment are separate.
