# COMP-WORK-LINKS-1 · Preserve work relationships

**Related documents** · [Roadmap](../../../ROADMAP.md) · [Feature](feature.json) · [Shared design](../COMP-ROOM-ACCEPTANCE/control.md) · [Control prerequisite](../COMP-WORK-CONTROL-1/plan.md) · [Relationship contract](relationship-contract.json) · [Recovery](../COMP-WORK-RECOVERY-1/plan.md)

Use the scoped identity, receipt and version checks from the [assignment contract](../COMP-WORK-CONTROL-1/assignment-contract.json) (new). One correction can affect multiple independent relationships. A shared lane is an observation source. The project authority determines which target can be cited.

## Implementation and acceptance

- [ ] Resolve the shared schema locally and validate [relationship-contract.json](relationship-contract.json) (new). Add lib/work-relationships.js (new) behind the control writer. Compare the pinned authoritative catalog with the local view. Refuse a missing target, stale authority, cross-project access without permission or ambiguous source identity. Resolve repeated unit IDs by lane, workspace and attempt evidence.
- [ ] Reuse [roadmap-unit-links.js](../../../lib/roadmap-unit-links.js) (existing, collectRecordLinks) for candidates and [unit-index.js](../../../lib/unit-index.js) (existing) for observations. Keep every ambiguous match visible. Show declared contributions first, then attributed suggestions. Preserve independent work and its reason. A workflow step, dependency, origin or textual mention cannot create a contribution. Block contradictory independent and contribution declarations until explicitly resolved.
- [ ] Preview without writing operational data. Return a deterministic digest over the exact scope, source and catalog revisions, before and proposed edges, expected work version and unresolved cases. Retain the review artifact privately. For apply, load that immutable preview, validate the actor and authorization against it, re-read all preconditions and fail closed on drift. Only an authorized operation can append the set of edits as one event per work item.
- [ ] Keep old and new values, evidence, actor and reason through rebuilds. Reversing an event requires a fresh preview of its inverse and current authorization. Refuse if an affected edge has changed. Resume a partial batch per verified receipt. Verify canonical read-back separately from each required projection and surface a pending or conflicting mirror without repeating the original change.
- [ ] Coordinate the existing operations effort OPS-RULE-OUTCOME-RECORDS-1 through a scoped adapter. Inspect unit_link.py, unit_record.py and unit_stamps.py (existing in operations). Check exact multi-feature round trips, wave versus parent, declared versus inferred values, clear and restore after rebuild. A lossy adapter stays read-only. No queue file or unit folder becomes a second writer.
- [ ] In test/work-relationships.test.js (new) use isolated real project catalogs and disposable records. Exercise multiple feature contributions, repeated IDs, standalone work, a moved feature, stale revisions, a partial failure and reversal. Compare untouched fields, prior events and item counts. Keep private captures outside Git.

## Operations adapter

The exporter must be able to report an observation before Compose knows its project or attempt. Use the read-only observation branch, with null for missing scope and an explicit reason whenever identity is incomplete. Keep distinct lane and unit observations, attempt identity, launch mark, source location and evidence digest. A repeated label is insufficient to identify a run. An unknown project stays unresolved. Never invent a project called `unknown`.

Preserve raw declarations separately from inferred candidates. A roadmap reference can identify a task, dependency or origin. Confirm the typed target against the designated project revision before proposing a contribution. Require distinct evidence for wave membership and parentage. During a rebuild compare current projections with the complete event history, including clear and reverse operations.

1. Export existing observations read-only. Preserve the queue history and local legacy fields. Compare the preview and rebuilt projections on an isolated copy.
2. When authorized, route supported operations through Compose and derive legacy projections from verified receipts. Reconcile one work item at a time. Refuse mixed ownership and unsupported edits.
3. To roll back, pause new effects for that scope, reconcile outstanding writes, retain every receipt and return the adapter to observation mode. Require an explicit transfer before any legacy writer resumes. Changing a switch alone cannot reverse previously accepted edits.

## Release boundary

The recovery integration needs the identity and conflict checks. It can run in observation mode while a legacy projection remains read-only. Historical repair is a separate authorized operation after a verified rehearsal. A successful preview never schedules remediation.
