# Combined roadmap acceptance

[Design](design.md) · [Record](feature.json) · [Membership](../COMP-ROADMAP-META/design.md)

- [x] Consume explicit child references from the [membership declaration](../COMP-ROADMAP-META/design.md) (new).
- [x] Read standalone table and feature records with [the snapshot reader](../../../lib/roadmap-reader/snapshot.js) (existing).
- [x] Test duplicate short IDs, unavailable children, a shared descendant, cycles and workspace binding in [composition tests](../../../test/roadmap-composition.test.js) (new).
- [x] Exercise the combined Portfolio view with real child sources in an isolated parent at desktop and mobile widths.
- [ ] Verify membership and classify outstanding parent rows before enabling the real parent. Keep unresolved rows visible.
- [ ] Enforce integration ownership across all writers, resolve parent-to-child references for other consumers and check independent application navigation.
