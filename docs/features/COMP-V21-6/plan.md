# COMP-V21-6 · End-to-end usability and performance

[Roadmap](../../../ROADMAP.md) · [Record](feature.json) · [Release sequence](../COMP-ROOM-ACCEPTANCE/v2.1.md#release-sequence)

**Release assignment · January 1, 2027.** Use the [operational release scope](../COMP-ROOM-ACCEPTANCE/release-scope.md#release-checks) for installed acceptance. Keep every journey in the register. Record the remaining portions under their assigned milestones, never as passes.

**PLANNED** · Starts after [suite navigation](../COMP-V21-5/plan.md), [Replay](../COMP-V21-REPLAY/plan.md) and [Portfolio](../COMP-V21-PORTFOLIO/plan.md).

Verify the integrated release against the [readiness checklist](../COMP-ROOM-ACCEPTANCE/readiness.md) using representative SmartMemory and Compose projects.

## Acceptance

- [ ] Check the [delivery stages](../COMP-ROOM-ACCEPTANCE/v21-build.md#delivery-checkpoints) with `python3 -B docs/features/COMP-V21-6/check-delivery.py` (new). Run `node docs/features/COMP-V21-6/check-progress.mjs` (new) to compare Monitor with the recorded targets, plans and roadmap. Record the scope and tested revisions before starting the installed rehearsal.
- [ ] Repeat the [planning acceptance cases](../COMP-ROOM-ACCEPTANCE/roadmap-2a.md#acceptance-cases) against the installed candidate. Record input versions, expected and observed sets, authorization, actual writes, failures and recovery. Verify the same behavior in a composed portfolio and a standalone project.

- [ ] Account for all 128 flows with revision, observed result and evidence. Walk idea to verified delivery and learning, including recovery, approvals, deep links, keyboard and phone.
- [ ] Compare cold and warm load, graph render and navigation latency against V2.0 on the same device and data. Record sample sizes, median and tail, investigate regressions and verify the deployed build separately.

## Build order

Use the [implementation guide](../COMP-ROOM-ACCEPTANCE/v21-build.md) (existing), [parity register](../COMP-ROOM-ACCEPTANCE/v21-parity.csv) (existing) and [panel checks](../COMP-ROOM-ACCEPTANCE/v21-panels.csv) (existing). Work in order. File paths are relative to Compose at the guide’s baseline. Recheck against the accepted release before editing.

### 6A · Packaged acceptance

Run the complete parity register against pinned packages. Exercise the same work across desktop, keyboard, touch and direct entry. Verify the installed versions before recording any result.

- Trace or reuse `package.json` (existing)
- Trace or reuse `src/App.jsx` (existing)
- Trace or reuse `src/mobile/MobileApp.jsx` (existing)
- Extend checks in `test/ui/audit17-rooms.test.jsx` (existing)

Flows · 001–118 plus 119–128, including all 85 panels

- [ ] Exercise [Decisions in place](../COMP-V21-DECISIONS/plan.md), flows 126–128 and P83–P85. Confirm replies without changing screens, preserve required approval checks, reopen historical evidence and verify all counts after a partial read and restart.

- [ ] Verify [Activity Replay](../COMP-V21-REPLAY/plan.md) on the installed suite. Follow 123–125 and P80–P82 with a delayed acknowledgment, missing evidence and a scope change. Check the list and graph agree at the playhead, the current state survives replay, and event inspection performs no work.

- [ ] Rehearse the [release additions](../COMP-ROOM-ACCEPTANCE/v21-build.md#v20-release-additions) against the installed app. Verify the saved build merge and discard independently, Build all with a newly blocked branch and an exact-run cost ceiling pause and recovery.

- [ ] Reproduce the release rehearsal below, repeat after restart, then verify deployment separately when authorized. No missing or deferred case can silently count as a pass.
- [ ] Record the observed result and evidence for each assigned path, including its failure and return behavior.

## References

- [Design contract](../COMP-ROOM-ACCEPTANCE/flows.md) (existing)
- [Feature record](feature.json) (existing)

## After acceptance

After V2.1 ships, use it for real work and begin the [V2.2 usability release](../COMP-UX-DOGFOOD-1/plan.md). Keep new capabilities in the backlog until the owner reviews those results.

[Audit agent session monitoring](../COMP-SESSION-AUDIT/plan.md) is a separate follow-up. Its findings do not gate this release.
