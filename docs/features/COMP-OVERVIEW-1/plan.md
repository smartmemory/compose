# COMP-OVERVIEW-1 · Make the redesigned Overview the default

[Roadmap](../../../ROADMAP.md#comp-overview-compose-home-and-room-navigation--planned) · [Feature record](feature.json) · [Follow-up across rooms](../COMP-OVERVIEW-2/plan.md)

## Decision

Owner decision, 15 December 2026. This supersedes the three-tab landing layout introduced by COMP-TABS-ROOMS-1 (see [changelog](../../../CHANGELOG.md#unreleased), December cockpit work). Replace it in the normal Compose entry point. Keep a single home. There is no trial period or permanent choice between home layouts. An operator should be able to see where a decision is needed, plan work by dependency and check capacity from the same screen.

## Starting point

The current home key is already `first`. Keep its address and preference handling in `lib/view-keys.js` (existing, lines 32–35 and 125–142). Integrate the layout into `src/App.jsx` (existing, lines 291–297) and `src/components/first/FirstScreen.jsx` (existing). Reuse the existing effort and fleet readers, refresh behavior, workspace selection and approval flow.

The read-only local prototype lives in `overview.html` and `src/overview/` (existing in the local checkout, uncommitted at filing). Its separate entry and saved data are for reference. Keep private snapshots and screenshots out of the product. The local review package is at `~/reg/my/codex/2026-12-13/wha/outputs/compose-ux/` (existing). Start with `audit.html`, `index.html`, `desktop.png`, `mobile.png` and `DESIGN.md`.

## Acceptance

- [ ] Opening Compose with no explicit destination shows the new Overview. A chosen start screen, restored room and valid deep link still work. All rooms, Briefing, Map, Storylines, Day and owner actions remain reachable.
- [ ] Show what each effort is doing. Separate decisions waiting on the operator, alerts, held efforts and held steps. Drill from a held step to evidence, then go back with filters and focus intact.
- [ ] Follow recorded prerequisites and downstream steps. Support a readable list on narrow screens. Flag cycles and missing data. Ordering ready work in a draft never dispatches a job or alters a record.
- [ ] Distinguish remaining quota, occupied slots, queue eligibility and the open job count. Show timestamps and stale or missing readings. Preserve the last successful reading on refresh failure and provide Retry.
- [ ] Verify the normal packaged entry against a real workspace in light and dark modes, on desktop and phone. Check keyboard search, back navigation, workspace isolation and the existing decision flow. Retire the standalone preview and the old landing layout. Route legacy tab links to the corresponding content within the new experience. Verify that no competing home is exposed.

The prototype demonstrated inspection and planning. Integration, release and verification of the new default remain open.
