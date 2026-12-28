# V2.1 suite continuity · Pass 1

[Suite walkthrough](suite-continuity.md) · [Pass 2 · Execution visibility](execution-visibility.md) · [V2.1 design](v2.1.md) · [Production checklist](readiness.md) · [Pass 3 · Delivery assurance](delivery-assurance.md)

December 23, 2026. Private interactive design study. The existing Monitor home, direct links and independent app entry points stay available. The Work view follows one selected item across the suite. Opening the study starts at a multi-repository review so that conflicting records are immediately visible.

## Interaction

1. From an idea, feature, wave or delivery record, follow the work. Show the promoted idea and enrolled feature together with the dated statements in their design documents. Preserve differences in prerequisites and commitment.
2. Choose a unit in the workflow strip. Job marks represent saved starts and exits. Selecting a job reveals the engine, start, end, exit and links to the associated brief and report. Keep a failed landing, the retry and any later review individually selectable.
3. Open Stratum at the associated run and step, then inspect the definition. A later follow-up sits outside the run. Where the run lacks workspace metadata, corroborate the definition, claims, job evidence and local destination history. A name match alone is insufficient.
4. Open Cadence at the exact queue row. Returning to Delivery preserves the linked records. Compare the preceding step in the run with the staffing scenario. Label the scenario and any unverified assignment or machine.
5. In Review and Agent workspace, keep historical job evidence alongside the coverage dates of later fleet readings. Count queue timestamps separately from local merges. A change carried by another job must show both incoming and expected revisions. Expose each repository destination.
6. Open Wiki at the selected brief, report, design or contract. Preserve access to the full library. Show the captured file fingerprint alongside a separate link to the current local file. Two job records may cite one path. The content at job time remains unknown without a pinned revision.
7. In Learning, keep a draft with its job in the current tab. Switching to another attempt must not reuse the text. If storage fails, disclose that the draft will disappear on refresh. No rule, lesson or approval changes through this study.

## Selection and return

Build on the [room return behavior](../../../src/components/cockpit/roomReturn.js), [session view](../COMP-WORK-CONTROL-1/session-view-contract.json), [execution records](../COMP-WORK-CONTROL-1/execution-contract.json) and [observations](observation-contract.json). Keep the current app address and the pinned work separate. A user can browse unpinned or return directly to the work.

| Selection | Resolve or recover |
| --- | --- |
| Workspace, project, feature, lane and unit | Resolve the workspace before looking up the project. Require one explicit feature link and one lane-qualified unit. Ask for a lane on repeated IDs. Reject a stale or ambiguous address without opening a different record. |
| Job, workflow and destination | Resolve a job within the selected unit, then the independently evidenced step and repository. Source job names are local locators in this study. Production needs durable work, attempt, execution and revision references. Changing the unit starts a new selection. |
| App address and document | Keep the app’s own step, operation filters or document identifier. A scoped document returns to its caller, including a detour through the full library. Keep reading position local. A link conveys no permission to execute or edit. |
| Evidence | Label the observation time and source. Distinguish queue status, recorded process exit, workflow outcome, Git ancestry, remote inclusion, deployment and measured results. Preserve disagreement. |

These are navigation requirements for the shared interfaces. The study uses a single known workspace and dated readings. Its locator format and sample sequence are private demonstration details.

## Browser checks on the private study

- [x] Follow linked units through Stratum, Cadence, Delivery, Agent workspace, Review and Learning. Verify the original steps and follow-up separately.
- [x] Open each job’s brief and report. Check fingerprints, local merges and any separate carrier. Preserve conflicting readings.
- [x] Reload and return from the same report. Check nested library return, filtered operations, Back, draft isolation between attempts and older links.

- [x] Exercise a repeated ID, unavailable document, wrong lane, stale step, incompatible selection and malformed address. Verify keyboard selection, expansion, Escape and narrow layouts at 390, 850 and 1,280 pixels, plus a 1,440-pixel desktop.

## Still open in production

- [ ] Repeat with independent workspaces, live permissions, moved or restricted sources, stale observations and server-issued identifiers. Recheck direct entry, reload and return in the separately deployed apps.
- [ ] For the [Pass 2 views](execution-visibility.md), prove actual assignments and observation freshness before presenting resource claims or live control.
- [ ] Keep delivery proof, measured learning, final UX acceptance and implementation blueprints as later passes. No production flow or backend gap closes on these browser checks alone.

Private files, screenshots and source data remain outside Git. Production enforcement, Wiki activation and roadmap changes are outside this pass.
