# Design Studio Lite · V2.2

[Roadmap](../../../ROADMAP.md) · [Feature](feature.json) · [Usability plan](../COMP-UX-DOGFOOD-1/plan.md) · [Release sequence](../COMP-ROOM-ACCEPTANCE/v2.2.md)

**Direction approved January 1, 2027 · Implementation planned.** The owner moved the [first working review](../COMP-DESIGN-STUDIO-LITE-1/feature.json) forward to run in parallel with V2.1 delivery. This supersedes waiting to start Lite until V2.1 ships. The parent milestone covers adoption against installed V2.1 and depends on both tracks. Keep the V2.1 candidate independent. Continue manual mockups until the library can import them.

## First working review

The reviewer should be able to say “this is where I got lost” and the implementer should be able to open the same state even after the project advances.

- [x] Define the shared review contract in `docs/features/COMP-DESIGN-STUDIO-LITE/review-contract.json` (new). Reuse existing project, feature, decision and history identities. Verify project isolation and read permissions on every reopen.
- [x] Open a feature's mockup library, import a working preview, keep its original revision and compare it with a successor. Contain preview interactions so a simulation cannot change real work. Preserve private snapshots outside product source, packages and shared fixtures.
- [x] Switch between dated snapshots and labeled example scenarios. Pin feedback to the exact revision, scene and interaction. Reopen it after a restart with the same project, release, filters, selected item and inspector. If a source is unavailable, say which part cannot be restored.
- [x] Record a design choice against a specific revision with rationale and unresolved notes. Let the implementer follow the handoff back to that state. Keep later revisions distinct. Design acceptance grants no authority to build, merge or release.

## Checks

- `npm test` runs `test/design-review/server.test.js`: two projects kept apart, and an old revision and its note left as they were. It uses throwaway projects and a free port.
- `npm run build && npm run test:mockups` walks the page in a browser: closed preview, return after a restart, a second visit to the same note, and an upload that stays with its mockup. It is not part of `npm test`, because it needs an installed Chrome, which `npm test` cannot count on, and it checks the last built page, which can be older than the source.

## First two review subjects

Use release readiness and the universal work inspector in one journey. The local reference is **Portfolio to release readiness, revision B**. The earlier decision scenario in revision A was illustrative. Neither is evidence of a shipping product.

- [ ] Keep Portfolio, Landscape, Command center and Activity. Open a release from its project card. Allow project and release changes and an all-projects comparison. Return to the originating view with its selection, date range, scroll position and focus intact.
- [ ] Open the same work in place from a project, release, dependency or decision. Identify the next actor, action, dependencies, outcome and missing proof. Navigate to another page only for a different activity.
- [ ] Compare the two January 1 readings at 23:13 and 23:19 SGT. At the first, a worker had returned and integration awaited acceptance. At the second, the result was accepted and integration dispatched. Keep the earlier note attached to the earlier reading. A launch claim cannot prove a running worker. A finished step cannot prove a merge or deployment.
- [ ] Trace freeze, independent review and evidence in parallel, consolidated fixes, final tests, installed checks and handoff. Verify publication, installation and post-release behavior separately. Also try a project with independent parallel deployments. Derive readiness from the actual workflow and revision evidence.
- [ ] Compare the proposed interaction with the installed workflow on desktop and narrow screens. Can an unaided reviewer identify who acts next, what changed and what still needs proof? Record errors, clicks, scrolling, detours and lost context before choosing what to implement.

## Deferred scope

Keep visual or AI-assisted authoring, reusable component management, cross-screen journey authoring, broader living requirements, automatic implementation fidelity checks and experiment analytics for full Design Studio. No release target is assigned to those capabilities.
