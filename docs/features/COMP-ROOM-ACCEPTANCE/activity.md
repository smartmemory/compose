# Portfolio and activity

[Roadmap](../../../ROADMAP.md) · [Backend plan](backend-plan.md) · [Observation contract](observation-contract.json) · [Launch contract](../../../contracts/launch-events.schema.json)

Portfolio shows the scope of the current roadmap revision. Project cards count confirmed identities, with disputed records separate. Resource lists can overlap. Each feature belongs to a single project. On a legacy source there is one source project with unknown product membership.

## Read and verify

Read `GET /api/roadmap/reader/activity?cut=…` with the same workspace header and roadmap cut. Optional exact `unit` and `job` filters select matching verified attempts. Coverage counts cover the whole workspace. A successful read includes the read time and the event time independently. The UI checks every 30 seconds while open. Its two-minute freshness window applies to individual observations. Stale attempts remain inspectable. Disconnect preserves the last dated report. Denial and cut expiry clear it. Empty means an accessible log with no launch events. There is no inference of spare seats, approval or landing.

The [reader](../../../lib/roadmap-activity.js) checks the existing feature log, a matching unit job receipt and Stratum state. By default the latter two roots are `ops/units` and `.stratum/ts/flows` below the workspace. For independent storage set the host environment variable `COMPOSE_ACTIVITY_SOURCES` to JSON with absolute physical `root`, `units` and `flows` paths. The root must match the selected workspace. Clients cannot supply paths.

1. At dispatch pin the workspace, project, code, run, step, optional wave, one-based Stratum attempt, responsible party and checkAt as version 1 scope. Send that same scope, job mark, unit, session, label and zero-based gate retry on each [launch event](../../../lib/launch-events.js), including spool replay. Preserve the original idempotency key. Changing identity requires a new attempt.
2. The unit's `<label>.job.json` must agree on unit, mark, session, label and scope. The flow ID and step must exist. Bind workspace, project, code, step, optional wave, unit and jobMark in the run's input.roadmap or that attempt's result.roadmap. Active steps require a running flow, ready step and the next Stratum attempt number. Running observations also require an accepted process receipt.
3. Missing, disputed or shared links, conflicting marks and missing corroboration stay outside confirmed totals. Read the highest attempt and retry numerically, including when its evidence is incomplete. A prior attempt cannot become current by arriving late. Unit IDs repeated across queues are excluded from launch selection.

## Replay an interval

The [local Replay reader](../../../server/activity-replay.js) serves `GET /api/builds/activity/replay`. Send the selected workspace header, a zoned `from` instant and an exclusive `until` instant. Each page has at most 500 events. To continue, keep those dates and pass both `revision` and `next` from the previous page. A server restart, a changed binding or an expired revision requires an explicit refresh. The reader retains up to six snapshots in memory for five minutes. It never wakes the controller.

- [Work receipts](../../../lib/activity-handovers.js) identify an offer, delivery, acceptance, returned work and independent verification separately. A retry must identify the earlier retired attempt. A new submission cannot verify itself.
- [Launch observations](../../../lib/activity-sources.js) require the same corroboration as Current activity. A process exit is evidence of an end. Only an explicit landing receipt could establish a merge.
- A wave comes from the verified launch scope. A lane comes from a matched, dated receipt or a job with a recorded start. The projection uses the same event order as Replay, even for receipts in the same second. Conflicting lane records leave the lane unconfirmed. The map places an attempt once according to the latest evidence through the playhead. Selecting an earlier receipt shows its own original evidence.
- The [retry queue](../../../lib/launch-events.js) supplies the inclusive deadline for a queued launch, six hours after the recorded reset or queue time. A refusal alone does not schedule a retry. A higher attempt number for the same workspace, project, run and step closes the older wait, even under a different job mark. Search only narrows the results after computing waits. The interval start, playhead or live reading determines which waits are still open.
- Replay warns about stale activity only for an open request or running job in the current window. Selecting a past interval does not ask the process to report again.
- The [window](../../../lib/activity-replay.js) orders events by time and source sequence, removes duplicates, withholds conflicting identities and marks earlier waits as carried. Carried receipts preserve their actual time and do not count as new events. Partial coverage limits what can be inferred from empty intervals.
- See the [contract](../COMP-V21-REPLAY/replay-contract.json), [event checks](../../../test/activity-replay.test.js) and [local service checks](../../../test/activity-replay-routes.test.js).

## Evidence and limits

The December 19 read-only browser check found 14,010 legacy launch events lacking the necessary identity. No confirmed live attempts were inferred. Legacy emitters need to supply scoped receipts before live activity can be attributed. No producer was switched on or historical event rewritten. The isolated Chrome check exercised six projects, feature detail, project switches, filtered empty, disconnect and restoration without another event at widths from 320 to 1,280 pixels. Run `node --test test/roadmap-activity.test.js` for duplicate, out-of-order, conflicting, stale, denied, missing and delayed reads.
