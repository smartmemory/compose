# Phase 1 · Execution service implementation blueprints

[Parent plan](../plan.md#execution-history-and-the-transition-from-claude-ops) · [Agreed behavior](../execution.md) · [Service contract](../api-mcp.md#first-service-boundary) · [Shared schema](../assignment-contract.json) · [Execution schema](../execution-contract.json) · [Examples](../check-execution.mjs) · [Approved suite design](../../COMP-ROOM-ACCEPTANCE/v2.1.md)

**Released for the isolated Phase 1 build.** Updated 2026-12-20 after source code review. Baselines are Compose `abedf65e`, Stratum `cc7b432` and `smart-memory-ops/units/OPS-LAND-STRUCTURED-ATTEMPT-RECORDS-1/brief-build.md` at `a11827bab6`. Paths below start at the Compose root. Recheck the named symbols against the implementation base.

## Delivery boundary

Claude implements T0(b) starting with 1.1. Astra owns oversight, independent review of each candidate and the final end-to-end recheck. This changes the proposed builder only. Compose still owns the work record and dispatch. Stratum owns configurable decisions. Cadence retains capacity and session management. The V2.1 design approval leaves the V2 service scope and all five blueprints unchanged. No screen changes, real launches, production writes, policy activation, new executor, ops adapter work or T1–T5 rollout belong here.

**Handoff to UI work · December 21.** Continue the numbered service slices and their original acceptance matrix. For any separately authorized Compose UI work, follow the [V2.1 implementation instructions](../../COMP-ROOM-ACCEPTANCE/plan.md#ui-implementation-from-december-21) from the first screen. Update existing views during integration. The private snapshot is a visual reference and adds no dependency to this service build.

The deliverable is an opt-in local service exercised in disposable workspaces. It records every try, can explain a refusal, respects human stops and can recover an interrupted multi-repository merge with the browser closed. Use real local Git objects and temporary bare remotes only. Keep permission to affect an enrolled workspace off. Preserve the existing review and recovery paths throughout.

| Build in order | Deliverable to review | Depends on |
| --- | --- | --- |
| [1.1 History](01-history.md) | Mixed journal replay, request, attempt allocation, key lookup | Reviewed T0(a) contracts |
| [1.2 Evidence and stops](02-evidence.md) | Verified authors, outcomes, scoped stop index | 1.1 receipt and replay |
| [1.3 Review and acceptance](03-review.md) | Exact snapshots, findings and non-author decisions | 1.2 provenance and scope |
| [1.4 Stratum policy](04-policy.md) | Pinned evaluation, exceptions, refusals and shadow comparison | 1.3 verified facts |
| [1.5 Dispatch and recovery](05-service.md) | One-use dispatch, restart and three client bindings | 1.1–1.4 together |

Keep changes separable by slice. Use an isolated branch per candidate from its reviewed predecessor. Start with the failing test named in that slice, implement the smallest path, run its checks and preserve passing evidence. Include the relevant changelog and contract documentation with the eventual code. Resolve a defect in its owning slice. A change to authority, scope or UX goes to Ruze before implementation.

## Corrections from source review

| Assumption to avoid | Observed implementation | Build consequence |
| --- | --- | --- |
| Add another schema to the loop | `lib/work-contracts.js:10–23` reads an enum on the first union branch. Execution uses nested actions and constants. | Register named direction validators explicitly. Keep ingress disabled through 1.4. |
| Every journal row can be a public command | `lib/work-journal.js:50–71` validates a command for every receipt. `lib/roadmap-history-export.js:22–33` reads its operation. | Validate internal entries separately, retain the envelope for readers and protect private evidence. |
| Reuse the assignment attempt | `lib/work-control.js:138–144` checks the current assignment or routes to recovery. | Branch before this check. Allocate a distinct execution attempt per try and preserve assignment history. |
| Public offer can seed execution | `lib/work-service.js:40–47` limits offers to review. `lib/work-assignment.js:85–87` requires an approved plan hash. | Bind the private controller to verified plan approval in 1.1. Exercise the real check in the isolated service. |
| Route by the innermost action | `lib/work-recovery.js:59–65` already handles a top-level `reconcile` against an executor receipt. | Preserve that handler. Only a nested execution action can reconcile a dispatch claim. |
| A work version alone fences dispatch | `lib/work-control.js:20–23,72–73` filters by project and subject. | Read workspace stops from the full locked journal and include their state in each decision check. |
| A preview proves authority | `lib/work-control-host.js:36–39,103–123` maps accounts and verifies a specific review relay. | Require verified execution roles and explicit decision proof. Keep the review signature domain separate. |
| A Stratum rule verdict is a dispatch decision | `../stratum/ts/src/policy/types.ts:32–52` exposes a bundle and individual rule results. | Bind the configured execution profile to that bundle and validate the resulting decision before append. |
| Await remote work inside the lock | `lib/work-journal.js:15–18` releases in a synchronous finally block. | Snapshot under lock, evaluate outside it, recheck under lock. Serialize the actual start with stops. |

## Review protocol

For each slice Claude supplies base and candidate SHAs per repo, changed paths, acceptance case IDs mapped to test names, commands and measured results, remaining gaps and rollback instructions. Include sanitized event IDs, receipts and before/after versions for critical sequences. Keep raw evidence and private records out of Git. Astra checks the actual diff and independently reproduces the indicated failure or race at the named commits. Record findings with severity and exact targets. Recheck any changed commit. A passing schema check alone cannot complete a slice.

Use Node 24 or newer for these instructions. Run the following from the Compose checkout in a fresh subshell for each test session. Run that slice's commands before leaving the subshell. Remove only the temporary directory created here. No provider credentials, active user configuration or production targets.

```sh
isolated="$(mktemp -d /tmp/compose-phase1.XXXXXXXX)" || exit 1
trap 'rm -rf -- "$isolated"' EXIT
phase_one_check() {
  env -i PATH="$PATH" HOME="$isolated" TMPDIR="$isolated" \
    COMPOSE_NO_PLUGIN_INSTALL=1 COMPOSE_NO_UPDATE_CHECK=1 \
    GIT_CONFIG_NOSYSTEM=1 GIT_TERMINAL_PROMPT=0 "$@"
}
phase_one_check node docs/features/COMP-WORK-CONTROL-1/check-execution.mjs
```

## Acceptance coverage

These are service-side proofs for the companion brief. Actual adapter routes, derived file rebuilding, lane measurements and production rollback remain later checks. A local simulation cannot count toward a live lane.

| Ops case | Primary proof | Slice |
| --- | --- | --- |
| A1, A4 | Refusals and READY coexist. Five tries retain five IDs and reasons. | 1.1, 1.2, 1.4 |
| A2, A11 | Stops survive new tries and interrupt both dispatch windows. | 1.2, 1.5 |
| A3, A3b, A3c | Exact acceptance, verified identical replay, changed tree despite similar patch | 1.3 |
| A5 | Neither wording nor timestamps decide. Changed bytes require verification. | 1.3 |
| A6 | Missing service, unknown class or unreadable rule holds and produces one warning per incident. | 1.4, 1.5 |
| A7, A14 | Lost reply, partial merge and rollback retain unresolved work. | 1.5 |
| A8 | Each exception enabled, disabled, missing proof and stopped | 1.4 |
| A9, A13 | Contradiction flagged once, missing observations excluded, no shadow authority | 1.4, 1.5 |
| A10, A12 | Headless operation, duplicate and conflict across clients and restarts | 1.1, 1.5 |

**Exit** requires all five review packets, tested restoration of mixed history, zero unintended effects and an independently reproduced headless run. Report T0(b) readiness separately from landing, deployment and cutover. T1 still requires a landed, runnable service and separate release.
