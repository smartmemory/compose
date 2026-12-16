# COMP-INITIATIVE-PATHS: plan

Design: [design.md](design.md). Contract: `contracts/initiative-paths.schema.json`. Roadmap: COMP-INITIATIVE-PATHS.
The reference calculation is the ops initiative print. It stays until a separate retirement decision.

## Shape

1. `lib/file-scope.js` (new): the `## Files` list parser and the path overlap rule.
2. `lib/initiative-paths-sources.js` (new): picks the config, reads records by git ref then working tree, build plans, jobs and file scopes. Read-only, never fetches.
3. `lib/initiative-paths.js` (new): the pure calculation and the normalized comparison block.
4. `server/initiative-paths-routes.js` (new): `GET /api/initiative-paths`, loopback only, absent in remote mode.
5. `src/overview/initiativeAvailability.js` (new): one rule for "can start together now", used by the summary and the page.
6. `src/overview/Initiatives.jsx` and `useInitiativePaths.js` (new): the Initiatives mode of Dependencies.
7. `bin/compose.js initiative-paths --json`: the same loader, calculation and contract as the route.

## Defaults (by comp-paths-build-opus, not owner-set)

- **Which workspace sees the ops graph.** The workspace root is a configured source repo, or the features folder the workspace declares in `.compose/compose.json` is a configured source's features folder. Paths are compared after resolving links. A name never matches.
- **Repo-qualified paths.** A listed path counts as repo-qualified by the config's `repo_prefixes` patterns. Without them, the ops source uses the rule stated in the ops reader it adapts, and a project source uses the folder names beside its configured repos. No repository name ships in Compose.
- **Independent or no recorded link.** Two entries of one initiative with every source read and no path between them are "Independent in this graph". Entries that share no initiative are "No recorded link", which never confirms a group.
- **Required approvals.** A `holds` row, or a `people` row whose role is exactly `owner decision needed`, holds the start. `before` (a later slice), `resolved: true` or `blocks_start: false` takes the hold off. Reviewers and designers are shown and never hold. Free text is never read as an approval.
- **Capacity.** A group is confirmed only when current readings name one distinct free slot per member on an active seat with quota left in both windows. Today's fleet reading gives a slot count and no seat per slot, so capacity stays "Unconfirmed" whatever the two counts say; a known slot shortfall and spent seats are listed beside it as two facts (fix r2). An empty slot list, or one with a slot that names no seat, is no match either, unless the slots that do name a seat are already enough (fix r3, by comp-paths-fix-r3-opus, not owner-set).
- **Reading age.** A capacity reading older than 10 minutes is not current.
- **Keys.** An initiative's key is its config `id`, else its first root. The all-initiatives value is `all`. A target's key is its end entry.

- **Whose plan (fix r2, by comp-paths-fix-r2-opus, not owner-set).** A build plan's state, order, gates and brief are used only when the config's `plans` row names it or its units folder is this project's or one of its sources' repository. Otherwise the step keeps its record's answer and the problem is listed.
- **Links with no proof (fix r2, same default).** An `unproven` row is never drawn. The pairs it may join, through umbrellas and open steps, are "not confirmed" and leave every group.
- **Which source (fix r3, by comp-paths-fix-r3-opus, not owner-set).** A source is its place in the config. Two sources may share a name; the page then shows each one's repository. A `plans` row whose source name fits more than one source is not applied and is listed.
- **After a step that is not applied (fix r3, same default).** No link is drawn to it. The later step keeps its own plan state, is not confirmed to start and is in no group, even when the plan says the earlier step is done. A build step that names no unit counts the same until it is done. A recorded link between two steps of that plan is kept.
- **Disputed running work (fix r2, same default).** Work whose job or plan step runs keeps its files and its place in the running list while its record is in conflict.

## Acceptance

- [ ] The contract is written before the code, with source identity, observed, modified and commit times apart.
- [ ] One test per rule in brief section 3.
- [ ] Invented inputs give the expected normalized Python output in Compose CI, without Python.
- [ ] Bare `?view=first&tab=plan`, legacy Map links and Plan next are unchanged.
- [ ] Desktop opens Lanes, phone opens List, with nothing graph-only.
- [ ] Back, Forward, reload and workspace switches keep or drop the right state.
- [ ] Real use 5 of 5 on isolated copies, parity passes on pinned inputs, and a deliberate mismatch is rejected.

## Coordination

COMP-OVERVIEW-2 and COMP-OVERVIEW-3 build after this unit. Shared files: `lib/view-keys.js`, `FirstScreen.jsx`, `Overview.jsx`, `FeaturePanel.jsx`, `lib/efforts-sources.js`, `overview-workspace.test.jsx`. The overlap adds no dependency.
