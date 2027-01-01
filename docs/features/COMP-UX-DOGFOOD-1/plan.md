# COMP-UX-DOGFOOD-1 · V2.2 usability release

[Roadmap](../../../ROADMAP.md) · [Record](feature.json) · [Release sequence](../COMP-ROOM-ACCEPTANCE/v2.2.md) · [Session monitoring](../COMP-SESSION-AUDIT/plan.md)

**V2.2 · Approved sequence, January 1, 2027.** Build the [Design Studio Lite review loop](../COMP-DESIGN-STUDIO-LITE/plan.md#first-working-review) separately while V2.1 ships. Manual prototypes continue until they can move into Lite. Use the installed V2.1 baseline for acceptance. Full authoring stays in the backlog.

- [ ] Use Lite first to review Portfolio → project release → universal work inspector → return. Reopen a note on the earlier snapshot after the handoff advances.
- [ ] Use that same review loop for subsequent usability work. Preserve the installed baseline, the accepted design revision and what changed in the implementation. Keep small corrections moving without a new mandatory approval step.

## Start with everyday work

Use the installed app to follow Compose development, with SmartMemory as a second project for comparison. Begin with the actual landing view and ordinary project settings. Use the earlier [journey inventory](../COMP-ROOM-ACCEPTANCE/v21-parity.csv) as a reference. Reuse previous first-use traces. They suggest where to look and cannot establish how often people struggle.

### Approved order of UX work

These questions guide the work. They do not require eight new screens. Revisit orientation first, then evaluate questions 2 through 4 together on the Monitor landing view. Use the release and inspector journey as the first trial of Lite. The [Monitor architecture study](monitor-architecture.md) is a proposal for review.

| User question | What a successful attempt looks like |
|---|---|
| 1. What am I looking at? | Identify the product, project, release and time window at a glance. Notice a missing source. |
| 2. What’s happening? | Trace parallel work, its agents and dependencies. Distinguish queued work, a dispatch and a verified worker. |
| 3. What changed since I was here? | Recover the right baseline, spot significant transitions and new issues, and distinguish landed from deployed. |
| 4. What needs me? | Separate personal decisions and approvals from team reviews. Check the applicable decision and its rationale, answer once and confirm what remains held. |
| 5. Can we ship? | Inspect the selected project and release, candidate revision, failed checks and missing evidence. Return to the same item across apps. |
| 6. What’s next? | Choose priorities using dependencies, sequence and current capacity. Recognize an unknown reading. |
| 7. How do I get something built? | Carry an idea through a plan, approval, explicit start and recovery. |
| 8. How well are we doing? | Relate delivery time, cost and quality to an outcome and check the next improvement. |

Across all eight, keep a consistent product, project and release selection. Reuse one work inspector. Use a popup when the person will return to the same task. Use a page to start another activity. Show lists for comparison or action, charts for patterns, and detail on demand. Preserve deep links and restore filters, focus and position. Measure repeated information and unnecessary interactions.

## Repeat for one task at a time

- [ ] **Observe.** Start with a real goal. Record the first unaided action, the answer reached and where help was needed. Include successful attempts. Distinguish wrong data, missing wiring and confusing presentation. Correct misleading results before polishing the display.
- [ ] **Select.** Review the most frequent and consequential problems with the owner. Prioritize failures, wrong answers and lost work. Then consider unnecessary clicks, typing, detours, scrolling, repeated information and waits. Reuse the same evidence for the agent session audit.
- [ ] **Simplify.** Try the smallest change that solves the problem. Prefer direct actions, clear labels and one source for each fact. Use a focused popup for inspection and navigation for another activity. Retain useful visualizations, keyboard access, context and deep links.
- [ ] **Compare.** Repeat the goal with equivalent data and permissions. Observe someone unfamiliar with the workflow without giving them the route. Compare correct completion, effort and lost context on desktop and relevant narrow layouts. Report simulated attempts separately. Reuse existing checks and add regression coverage only for distinct risks.
- [ ] **Keep or revise.** Keep a change when the result is more accurate or easier to reach without losing safeguards. Otherwise revise or revert that change. Release straightforward V2.1 corrections as patches while larger interaction changes mature in V2.2.

## Finish and hand off

- [ ] For each priority journey agreed with the owner, record the installed revision, before and after evidence, remaining friction and disposition. Verify that the result is correct before claiming a speed improvement.
- [ ] Resolve material regressions and blockers in the selected journeys. Keep lesser issues on the existing feature list. Verify the integrated V2.2 build with those journeys.
- [ ] Review outcomes with the owner and choose the first V2.3 increment. Release approval for V2.1 does not authorize later releases, live reviewed starts or Wiki activation.

No fixed observation period, new reporting system or mandatory UX score is required. A single before-and-after example can justify a small correction. Broader claims need repeated observations.
