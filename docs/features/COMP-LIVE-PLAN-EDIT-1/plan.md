# COMP-LIVE-PLAN-EDIT-1 — Plan (filing only)

**Status:** PLANNED (start HELD until the owner lifts the Compose hold)
**Date:** 2026-11-29
**Ops unit:** `smart-memory-ops/units/OPS-LIVE-EDITABLE-WORK-DAG-1/` (cross-link both ways)
**Roadmap:** `ROADMAP.md` section COMP-LIVE-PLAN, row `COMP-LIVE-PLAN-EDIT-1`

## Shape (owner-picked, not open for redesign)

The work plan (a DAG of steps) is filed in Compose. Every change to a live plan is a logged record: add a step, remove a step not yet started, reorder, re-point a step (brief, model, seat, environment), hold and release, stop a running step. Cadence picks the next ready step; Stratum or the land tool runs it.

Owner 2026-11-29 (verbatim): "we should also be able to dynamically modify the process DAG as it runs if needed" / "ok so compose, no need to do more research"

Owner 2026-11-29 (verbatim): "this ties into dynamic workflows too though, compose should be able to create them on the fly (stratum outputs I imagine)". Compose may create a workflow on the fly and hand it to Stratum to run.

## Rules (default by s1-chat, not owner-set)

- A change never lets two lands run at once.
- A change never drops a security review.
- A change never loses a step silently: a removed step stays in the log with who and why.
- An owner order to stop or reorder passes with his quoted words, once, logged (owner 2026-11-29, verbatim: "nothing should be able to override my kill command through you as a proxy").

## Existing to extend (re-confirm before build)

- (existing) `lib/build.js` build DAG and ready pump; `ROADMAP.md`; `docs/features/<ID>/`.
- (new) plan store, change-record log and its contract file under `contracts/` (no data shapes in prose here).
- (new, 2026-12-01, COMP-PLAN-RECORD-BUILD-1, piece 1) `contracts/work-plan.schema.json` (plan, step, change record), `lib/work-plan.js` (store, fold, rules: the one door) and `lib/work-plan-cli.js` (create, change, show, list). Importer for the hand `## DAG` tables: smart-memory-ops `claude/scripts/plan_dag.py import`. Fix round 1 (2026-12-01): `lib/work-plan-graph.js` (candidate check on every door: at most 1000 steps, unique names, graph); every change needs a reason; a table import is held to the edit rules (expected version, done and running steps protected, no replacement of a plan edited since its last import; unchanged is decided on the parsed table).
- (new, 2026-12-01, COMP-PLAN-JOB-WRITE-1, piece 2) `lib/work-plan-job.js` (`link_job` op: a launched job's link and its end on one step) and `list --full --json` in `lib/work-plan-cli.js`; writer: smart-memory-ops `claude/scripts/plan_job_link.py` called from `detach_job.py` (launch, gate refusal, end seen by `status`). Acceptance 2 (2026-12-01): the "failed step 2" half now exists: a job's own end can move its running step to FAILED with the reason; the retry step is added with `add_step` (piece 1). Not ticked: the full note runs through the live view (pieces 3 to 5).

## Acceptance criteria (frozen real-use notes; build is done when these pass)

- [ ] 1. A chain of four lands is running step 1. Step 4 is moved ahead of step 2. Order is 1, 4, 2, 3; the log shows the change, who, when.
- [ ] 2. After a failed step 2, "retry step 2 with one environment setting" is added. It runs next; later steps wait on it.
- [ ] 3. All non-release steps are held. Only release steps start; held steps show as held, none lost.
- [ ] 4. The running step is stopped with the owner's quoted order. It stops, nothing refuses, the next ready step starts only if the plan says so.
- [ ] 5. Two changes arrive at once that would start two lands together. The second is refused with the reason.
- [ ] 6. Mid-run, a new three-step workflow is asked for in plain words. Compose creates it, Stratum runs it, and it shows in the same plan and log as the filed steps.

## What can change, by state (owner 2026-11-29)

Owner (verbatim): "how a flow takes a changed plan is the bits which are done are immutable and the bits which are queued are mutable.  the nuance is what happens to running bits, are they immutable or mutable?" then "so we break it down into more granular bits with rules around each part"

- Done bits are immutable. Queued bits are mutable.
- A running step is not one block: it is broken into smaller bits, and each bit carries its own rules. Inside a running step the finished bits are immutable and the bits not yet started are mutable.

Reading by s1-chat, not owner-set:
- Each kind of step (agent job, land, deploy, release) declares its bits and, per bit: may it be stopped mid-way, may it be changed while queued, is it all-or-nothing (a push).
- The one bit executing right now is the smallest unit: it finishes or is stopped, never changed in place. A stop on an all-or-nothing bit waits for its end and says so.
- Every change and every stop is a logged record against the bit.

## Open design question (reading by s1-chat, not owner-set)

"Stratum outputs" is read as: Compose emits a Stratum flow for each plan or plan change. How a Stratum flow that is already running takes a changed plan is open.

- [ ] 7. A land is running its tests (bit 2 of 4). Its "which box" setting for the later record bit is changed: accepted. A change to the tests bit is refused as running. A stop during the push bit waits for the push to end and says so.

## Out of scope

No code in this filing. CHANGELOG untouched (nothing shipped).

