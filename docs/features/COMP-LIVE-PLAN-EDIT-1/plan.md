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

## Acceptance criteria (frozen real-use notes; build is done when these pass)

- [ ] 1. A chain of four lands is running step 1. Step 4 is moved ahead of step 2. Order is 1, 4, 2, 3; the log shows the change, who, when.
- [ ] 2. After a failed step 2, "retry step 2 with one environment setting" is added. It runs next; later steps wait on it.
- [ ] 3. All non-release steps are held. Only release steps start; held steps show as held, none lost.
- [ ] 4. The running step is stopped with the owner's quoted order. It stops, nothing refuses, the next ready step starts only if the plan says so.
- [ ] 5. Two changes arrive at once that would start two lands together. The second is refused with the reason.
- [ ] 6. Mid-run, a new three-step workflow is asked for in plain words. Compose creates it, Stratum runs it, and it shows in the same plan and log as the filed steps.

## Open design question (reading by s1-chat, not owner-set)

"Stratum outputs" is read as: Compose emits a Stratum flow for each plan or plan change. How a Stratum flow that is already running takes a changed plan is open.

## Out of scope

No code in this filing. CHANGELOG untouched (nothing shipped).
