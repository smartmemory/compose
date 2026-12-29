# COMP-V21-1 · Shared visual components and navigation

[Roadmap](../../../ROADMAP.md) · [Record](feature.json) · [Design](design.md) · [Release sequence](../COMP-ROOM-ACCEPTANCE/v2.1.md#release-sequence)

[First build and compatibility checks](../COMP-ROOM-ACCEPTANCE/v21-start.md)

**IN_PROGRESS** · [Isolated implementation authorized December 28](../COMP-ROOM-ACCEPTANCE/v2.1.md#design-and-start-decisions). Verify the V2.0 baseline before integration.

Keep release integration separate from the private implementation. Reuse the Compose shell, density preferences, inspection and expansion controls.

## Acceptance

- [x] Run the [address compatibility check](check-routes.mjs) (existing) against the release and the candidate.

Run in parallel with [COMP-V21-GRAPH](../COMP-V21-GRAPH/plan.md) on the V2.0 candidate. [Roadmap planning and acceptance](../COMP-ROOM-ACCEPTANCE/roadmap-2a.md) defines the shared handoff.

- [ ] Open Monitor by default and honor explicit destinations and saved links.
- [ ] Navigate grouped rooms by keyboard and phone, expand a visual and return to the same selection with focus restored.

## Build order

Use the [implementation guide](../COMP-ROOM-ACCEPTANCE/v21-build.md) (existing), [parity register](../COMP-ROOM-ACCEPTANCE/v21-parity.csv) (existing) and [panel checks](../COMP-ROOM-ACCEPTANCE/v21-panels.csv) (existing). Work in order. File paths are relative to Compose at the guide’s baseline. Recheck against the accepted release before editing.

### 1A · Shell and return

Render one destination registry in grouped desktop navigation and the phone menu. Keep project scope separate from lane filters. Reuse the existing parsers and keyboard behavior.

- Trace or reuse `src/App.jsx` (existing)
- Trace or reuse `lib/view-keys.js` (existing)
- Trace or reuse `lib/url-state.js` (existing)
- Trace or reuse `src/overview/RoomFrame.jsx` (existing)
- Trace or reuse `src/mobile/MobileApp.jsx` (existing)
- Extend checks in `test/ui/first-rooms.test.jsx` (existing)

Flows · 010, 031, 035, 091, 092, 095, 096, 105, 106, 107, 110, 115

- [ ] Open a direct link against a different saved default, reload, switch projects with identical short codes and return via Back. An unavailable link names what failed and preserves a way back. Never open a same-named substitute.
- [ ] Record the observed result and evidence for each assigned path, including its failure and return behavior.

### 1B · Shared surfaces and saved views

Apply the visual rules to one real chart, list and inspector first. Reuse the mounted visual and existing tab storage. Keep settings preview and separate windows consistent.

- Trace or reuse `src/index.css` (existing)
- Trace or reuse `src/display.css` (existing)
- Trace or reuse `src/visuals.css` (existing)
- Trace or reuse `src/components/ExpandVisual.jsx` (existing)
- Trace or reuse `src/components/cockpit/SavedViews.jsx` (existing)
- Trace or reuse `src/lib/savedViews.js` (existing)
- Extend checks in `test/ui/expand-visual.test.jsx` (existing)
- Extend checks in `test/ui/saved-views-app.test.jsx` (existing)

Flows · 011, 108, 109, 116, 117

- [ ] R01. Name two filtered views, change one, reopen both after refresh and confirm an independently opened tab cannot overwrite either. Expand, inspect, dismiss and restore pan, selection, scroll and keyboard focus.
- [ ] Record the observed result and evidence for each assigned path, including its failure and return behavior.

## References

- [Design contract](../COMP-ROOM-ACCEPTANCE/v2.1.md) (existing)
- [Feature record](feature.json) (existing)

## Implementation checkpoint

### Local macOS launch

[Compose for macOS](../../../scripts/macos/README.md) (new) · [Background service](../../../scripts/macos/compose-service) (new) · [Integration test](../../../test/macos/service.test.js) (new)

- [x] Open the same workspace and UI from the Dock, with the existing service still running. Preserve the browser entry and local access checks.
- [x] Start a stopped checkout without a terminal. Check two launches together, one service, a separate project, an update in progress and an explicit stop. Leave login startup off.
- [ ] Repeat the Dock launch check against the final accepted release.

### Navigation

Desktop and narrow navigation now share 17 destinations, with the original tools reachable alongside them. Product planning opens grooming, Agent workspace opens sessions, and Learning loop opens lesson history and feedback. Later steps extend these destinations. The separate phone application keeps its existing pages.

- [x] Run the URL checks and 140 focused tests in 16 files. Verify the built UI against a local server using a disposable roadmap. Check narrow and wide layouts, same-room navigation, Back, saved filters after reload, independent tabs, full screen and keyboard focus. Confirm compact labels and touch previews.
- [x] Verify [project recovery and reading position](../../../e2e/suite-navigation.spec.js) on a local server. Switch projects with overlapping codes from Fleet, use Back and Forward, explicitly return to the original project or stay, and handle an unavailable project. Check search, map tools, browser refresh and a first visit to Fleet from Settings and Review.
- [ ] Repeat against the accepted packages, including device checks and remaining flow-by-flow evidence. Keep visual sign-off separate from the source checks.

### Updating a saved view

- [x] In **Saved views**, choose **Update** beside one name. Confirm the new page and filters, or cancel to keep the previous bookmark. Keep the name, selection and supported filters within this project and tab. Leave unsaved form text out of the bookmark. A missing or changed bookmark requires a fresh selection. A failed save leaves the previous value intact.
- [x] Verify two independent tabs and two differently filtered views across reload, a narrow touch screen and keyboard return in the [browser checks](../../../e2e/saved-views.spec.js). The first Escape dismisses an open card preview. The second leaves full screen and restores the selected card, pan, zoom, reader scroll and keyboard focus. Check damaged storage and refusal in the [drawer tests](../../../test/ui/saved-views.test.jsx).
- [ ] Repeat in the final package with the other shared surfaces and devices.
