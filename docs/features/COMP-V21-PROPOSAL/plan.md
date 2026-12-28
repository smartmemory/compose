# COMP-V21-PROPOSAL · Review a multi-feature proposal and its deliverables

[Roadmap](../../../ROADMAP.md) · [Record](feature.json) · [Planning sequence and acceptance](../COMP-ROOM-ACCEPTANCE/roadmap-2a.md) · [Implementation guide](../COMP-ROOM-ACCEPTANCE/v21-build.md)

**PLANNED** · Starts after [COMP-V21-GRAPH](../COMP-V21-GRAPH/plan.md).

## Implementation and acceptance

Use the [G1 projection](../COMP-V21-GRAPH/plan-contract.json) (existing draft).

- [ ] Extend `lib/planning-draft.js`, `pipelines/plan.stratum.yaml` and `lib/roadmap-bulk.js` (existing). Turn a saved idea, brief or structured API request into one editable draft. Show scope, proposed identities, alternatives, required outputs, producers, consumers and acceptance criteria. Keep drafts resumable and inert. Do not require chat or a model to author a plan.
- [ ] In `lib/roadmap-graph/deps-gen.js` and `lib/roadmap-service.js` (existing), distinguish origin from strength. Show source revision, reason and confidence. Accept, edit or reject suggestions individually. Reuse rejections for unchanged evidence. Changed evidence reopens review. Run full validation on the proposed graph and show the exact delta before filing.
- [ ] Bind approval to the reviewed versions and target. Require a receipt from each affected owner. Show partial filing honestly, retry only absent writes and prevent duplicate IDs. Separate filing, active commitment, output acceptance and permission to start.
- [ ] Extend `test/roadmap-service.test.js` and `test/roadmap-plan-golden.test.js` (existing). Cover the extra prose suggestion, missing target, changed source and a partially approved cross-project proposal. Require frozen input hashes and independent outcomes for transfer. A command exit alone cannot satisfy that milestone.
