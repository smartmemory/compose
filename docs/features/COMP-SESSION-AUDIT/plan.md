# COMP-SESSION-AUDIT · Audit agent session monitoring

[Roadmap](../../../ROADMAP.md) · [Record](feature.json) · [Run after V2.1 acceptance](../COMP-V21-6/plan.md) · [Journey register](../COMP-ROOM-ACCEPTANCE/v21-parity.csv)

**PLANNED** · Part of [V2.2 usability](../COMP-UX-DOGFOOD-1/plan.md). Start with real usage after V2.1 ships. This audit does not block V2.1. Record future workspace behavior as deferred when it is unavailable.

## Task 1 · Can I tell what each agent is doing and when I need to act?

- [ ] Trace a real Claude session and a real Codex session from Monitor, Fleet and Agent workspace to the project, work item, attempt and machine. Include both direct and delegated work. Compare displayed identities with independent session and job records. Show which sources support each association and where a link cannot be proved.
- [ ] Compare active work, an idle session, a tool still running, a wait for an owner decision, a handoff awaiting acceptance, a quota hold, lost contact, a finished job and a stopped session. Distinguish last contact from meaningful progress. Record what each surface shows, its source timestamp and how long changes take to appear.
- [ ] In disposable projects check duplicate names, parallel worktrees, a reconnect, a restart, a late event, a retry, a session transfer and a stale or missing feed. Confirm that one attempt cannot take credit for another. Verify counts, alert clearing, drill-down and return on desktop and mobile.
- [ ] Reconcile journeys 075, 078, 079, 094, 110, 114 and 116 with the existing register. Compare the observed UI with `server/session-routes.js`, `server/fleet-routes.js`, `src/lib/agentSessionStatus.js` and `src/components/vision/SessionsView.jsx` (existing). Check source coverage before drawing conclusions about missing sessions.
- [ ] Deliver a discrepancy table in `report.md` (new) with tested revision, expected and observed state, timestamps, severity, reproduction, affected system and a linked fix or explicit gap. Separate missing data from display bugs and untested behavior.

Keep live observation read-only. Use disposable sessions for state changes and clean them up. Keep private transcripts, message bodies and credentials out of the report. File fixes separately.
