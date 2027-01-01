# Test visibility and management

[Compose roadmap](../../../ROADMAP.md#comp-test-management-test-visibility-and-management--planned) · [Initiative](feature.json) · [First feature](../COMP-TEST-MANAGEMENT-1/feature.json)

**[Planned for V2.3](../COMP-ROOM-ACCEPTANCE/v2.2.md).** Teams already select, run, investigate and maintain tests. Compose will connect that work to the behavior a change is meant to deliver and the evidence behind a release. The scope of the first release is open.

## First feature · COMP-TEST-MANAGEMENT-1

Start with a release containing a failure, a successful retry and an untested change. Let the owner see what was verified, inspect the underlying results and rerun the relevant checks with the required permissions.

- [ ] Trace a user flow to its checks, revision, environment, attempt and result. Distinguish missing evidence, skipped checks and actual failures.
- [ ] Inspect the first failure and later retry together. Preserve history and show when evidence applies to a different revision.
- [ ] Show what a selected rerun will execute and record its outcome without silently changing release requirements.

## Scope to settle

Compare a dedicated test workspace with controls in Review and Delivery. Consider coverage by behavior, runtime, recurring failures, ownership and maintenance cost. Use existing run logs and source metadata to flag possible overlaps cheaply. Show the unique behavior each test protects before proposing consolidation, moving a check to a nightly run or removing it. Similarity alone cannot justify deletion.

Build on [flow verification](../COMP-VERIFY-FLOW-1/feature.json), unreliable test handling (`COMP-FLAKE-DISPOSITION-1`) and [delivery assurance](../COMP-V21-3/feature.json).
