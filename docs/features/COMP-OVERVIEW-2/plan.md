# COMP-OVERVIEW-2 · Carry the Overview design through the other rooms

[Roadmap](../../../ROADMAP.md#comp-overview-compose-home-and-room-navigation--planned) · [Feature record](feature.json) · [Depends on COMP-OVERVIEW-1](../COMP-OVERVIEW-1/plan.md)

## Scope

Replace the existing room-specific header navigation with the shared Overview shell. Retire each old navigation path as its destination moves, keeping redirects for saved links. Keep one navigation model while moving between project work, execution, review and history. Use the first feature's audit and visual references. Preserve the room registry in `lib/view-keys.js` (existing, lines 156–177), availability checks, deep links and keyboard access. Reuse the Compose shell in `src/App.jsx` (existing). Coordinate with COMP-ROADMAP-SCREEN-MAP-FINISH-1, existing COMP-UI-AUDIT-FIXES work and Forge's FORGE-DS-1 shared design system proposal.

## Acceptance

- [ ] Keep project and feature context visible through Ideas, Design, Build and Review. Back restores selection, search, filter and scroll state. Move project management actions out of the routine navigation path.
- [ ] Explain the scope and units of roadmap groups, dependency graphs and record lists. Maintain focused and whole-graph exploration, and keep Day available for history.
- [ ] Distinguish requests requiring an answer from decision history. Preserve existing approval, confirmation and permission checks.
- [ ] Align Fleet, Sessions, Usage and Process on timestamps, units and recovery. Differentiate empty results, filters, missing sources and disconnection. Recheck the editor, builds, validation and QA with connected data because the audit saw interruptions.
- [ ] Preserve Library, Settings, optional rooms and advanced controls. Use plain labels with contextual help. Check both themes, keyboard and phone navigation, and package availability.
- [ ] Walk a real feature from project selection through review and back. Verify all actions are reachable and context survives. Remove duplicate navigation controls and superseded layout code.

Scheduling policy, launch automation and changes to embedded products' internals are outside this filing.
