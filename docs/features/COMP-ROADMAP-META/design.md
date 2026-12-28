# Roadmap membership

[Roadmap record](feature.json) · [Read-only rollup](../COMP-ROADMAP-COMPOSE/design.md) · [Original design](../../plans/2026-06-21-roadmap-planning-model-design.md)

The first consumer of local `.compose/roadmap.json` is Roadmap → Portfolio. Its scope is membership and references. Put the file only in a workspace that combines other roadmaps. A child can also declare its own children.

```json
{
  "workspaces": [
    { "id": "mobile", "links": ["APP-1"] },
    { "id": "platform" }
  ],
  "integrationItems": ["RELEASE-1"]
}
```

Use registered workspace IDs. Each link names a record owned by that child. Use its exact local ID, including the project qualifier for a portfolio. Link codes must be unique within one manifest. An integration ID names a record owned by this parent. Membership accepts neither filesystem paths nor copies of titles, status, priority, milestones, approval data or assignments. Sharing milestones is separate future work.

Keep the membership file under the parent's version control. Removing it disconnects this view and leaves all source roadmaps intact. The project model and execution settings stay in the existing portfolio manifest. No writer gains authority through a membership declaration.

## Navigating nested membership

From [Portfolio](../COMP-ROADMAP-COMPOSE/design.md), search a parent to include its descendants. Matches display the source workspace and local ID. The tree lists a shared workspace at its shallowest level and names the other parents. A declared link in a prerequisite opens the cited child, even if a different child has a record with the same ID. Back restores the search. An unresolved reference remains a check, without granting permission to edit or start work.
