# COMP-ROOM-REVIEW · Validation, QA and owner decisions

**Related documents** · [Roadmap](../../../ROADMAP.md) · [Feature record](feature.json) · [Shared design](../COMP-ROOM-ACCEPTANCE/design.md) · [Flow register](../COMP-ROOM-ACCEPTANCE/flows.md) · [Shared navigation](../COMP-OVERVIEW-2/plan.md) · [Work and handoff control](../COMP-ROOM-ACCEPTANCE/control.md)

Show evidence and impact with each request. Keep pending work, validation results and decision history distinct across entry points.

**[Delivery order](../COMP-ROOM-ACCEPTANCE/wave-audit.md#wave-sequence)** · 2 Monitor (063) · 3 Control (030, 061, 062, 093).

**[V2.1](../COMP-ROOM-ACCEPTANCE/plan.md#ui-implementation-from-december-21)** · Follow the feature into Review and inspect a recorded unit. Distinguish review activity from an approval.

**V2 functional example** · `delivery/index.html?decisions=1#history` in the private 16 December study. See the [access notes](../COMP-ROOM-ACCEPTANCE/design.md#study-access).

**Inventory** · 030, 061, 062, 063, 093

**Inspect first** · `src/components/vision/DashboardView.jsx` (existing), `src/components/vision/ValidateView.jsx` (existing), `src/components/cockpit/DecisionsPane.jsx` (existing)

**Contract** · [review-evidence-contract.json](review-evidence-contract.json) (new): `GET /api/review-evidence`, `/api/review-evidence/compare` and the `version` and `review` parts of `GET /api/validate`. [gate-change-contract.json](gate-change-contract.json) (new): `GET /api/vision/gates/:id/change`, `/api/vision/gates/:id/versions/:version` and the `changes` part of `GET /api/vision/items/:id/artifacts`. [release-record-contract.json](release-record-contract.json) (new): `GET /api/release-record`, the running version in `GET /api/health` and the receipt that `compose release` takes.

## Acceptance criteria

- [ ] Follow a request through delivery, acceptance, first evidence, submission and verification on one timeline. Return responsibility to the requester when a verdict arrives. Distinguish an outdated reply from the current attempt and keep both inspectable.
- [ ] Open the same pending gate from the project, Monitor, Delivery and an alert. Show the requested decision, reason, supporting evidence, affected work and remaining uncertainty in place.
- [ ] Inspect validation, QA and the affected test scope. Follow a failing check to its source. Mark stale, skipped, unavailable and unrun checks distinctly from successful results.
- [ ] Compare proposed changes with the original. Exercise clarification, revision, refusal and cancel when those options exist. Preserve the existing permission and packaged approval paths. Only an explicit authorized answer may resolve the gate.
- [ ] Reopen a resolved request and inspect who answered, when and against which revision. Test a stale request and repeated submission. Reconcile the result across entry points without a second answer.
