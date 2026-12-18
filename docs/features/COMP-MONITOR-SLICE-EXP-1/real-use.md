# COMP-MONITOR-SLICE-EXP-1: real-use notes for the 8 Overview tasks

Written before any build (step E0). Right answers come from the task text (`COMP-ROOM-ACCEPTANCE/{flows,verification,plan}.md`, wave-audit "Remaining work") and the seed, never from what a screen shows today. Specs: `e2e/monitor-slice/NNN-*.spec.js`, run against the seed server (`e2e/monitor-slice/seed-server.mjs`, loopback only, fixtures in `fixtures/`). Each check id is `OV-<task>-<letter>`; letters a-d are the task's main checks, e-h are the four reading states.

**Reading states, same for every task:** (e) genuinely empty: the source answered with nothing, the screen says nothing is recorded and shows no counts; (f) denied: HTTP 403, the screen names the refusal and shows no data; (g) stale: a good reading, then the source is lost and Refresh pressed, the kept reading stays, says it is the last known one and keeps its read time; (h) offline with no earlier reading: the screen says it cannot read and shows no figure (never 0, never "none").

**Hooks the checks assume (absent on main; the build must provide them):** `situation`, `situation-limit`, `situation-observed`, `situation-decisions`, `situation-work`; `overview-step-attempt`; `capacity-binding`, `capacity-eligibility` (separate elements, neither inside the other); `queue-next-eval`, `queue-decided-at`; `read-boundaries`; a `dialog` for the key; `path-row` rows carrying `data-from` and `data-to`, `aria-selected` for selection. Existing hooks used: `overview-effort-<id>`, `overview-drawer`, `overview-effort-history`, `overview-day-history`, `overview-seat`, `overview-seats-retired`.

Seed facts the answers use are recomputed in `data-truth.md` section 1.

## 001 Read the situation
Notes a user starts from: "I opened the Overview to see where things stand."
- OV-001-a Counts: decisions awaiting me, held efforts, held steps equal the efforts feed (`/api/efforts` `waiting`, `efforts[].state`, `efforts[].pieces[].state`): 1, 1, 1.
- OV-001-b The limiting allowance is named from `seats.bars` (smallest remaining window among active seats): seat2, 5h, 8%.
- OV-001-c Decision, work and limiting allowance carry one observation time (`asOf`, 10:00 UTC), not three.
- OV-001-d The situation block lists the held work by name.
- OV-001-e..h states (see above); source for each: `/api/efforts`, `/api/fleet`.

## 002 Find the work behind a number
- OV-002-a "1 held effort" opens exactly the held efforts (`efforts[].state=held`).
- OV-002-b "1 held step" is a control listing Payment step with its effort.
- OV-002-c A step opens its exact attempt: `pieces[].today.unit` (U-A3) shown in `overview-step-attempt`.
- OV-002-d Closing a step returns to the effort at the same drawer scroll position (needs a short viewport; the check proves the drawer scrolls first).
- OV-002-e..h states, source `/api/efforts`.

## 003 Trace a single effort
- OV-003-a Steps A1-A4 listed; drawn edges equal the recorded edges of the effort (A1>A2, A2>A3, A2>A4, A4>ghost).
- OV-003-b Step A2 shows what it needed first (A1) and unlocks (A3, A4) with each edge's cite (`edges[].cite`).
- OV-003-c The end `Z9` (not in this reading) is kept and labelled unresolved.
- OV-003-d Following a linked step opens it; Back returns.
- OV-003-e..h states, source `/api/efforts` `edges`.

## 008 Check whether work can fit
- OV-008-a Slots used / total equal `fleet.sources.stratum.value` (3 / 8).
- OV-008-b Each active seat with a reading shows its 5h and 7d remaining (`seats.bars[].fiveH.left`, `.sevenD.left`); retired seat3 is excluded and named; uncertain seat4 is flagged and shows no invented figure.
- OV-008-c Binding limit (seat2, 5h, 8) in `capacity-binding`.
- OV-008-d Eligibility (2 launchable, `cadence.readiness.launchable`) in `capacity-eligibility`, apart from the binding limit.
- OV-008-e..h states, sources `/api/efforts` seats and `/api/fleet`; offline never shows `0 / 0`.

## 009 Explain the queue
- OV-009-a Every queue row (`cadence.ready[]`) with its decision, as `decision · title`.
- OV-009-b Blocked rows give `ready[].blocker` word for word.
- OV-009-c Decision time equals `cadence.generatedAt` (09:59 UTC) in `queue-decided-at`.
- OV-009-d Next evaluation reads unavailable: the source has no field for it, so no time is invented.
- OV-009-e..h states, source `/api/fleet` cadence.

## 011 Read the key and data boundaries
- OV-011-a The key opens by keyboard, defines held, moving, done, you, next; Escape returns focus to its opener.
- OV-011-b Every source in `efforts.sources` is listed in `read-boundaries` with its read time.
- OV-011-c A source with no reading is marked "not covered", never zero.
- OV-011-d A period with no coverage is marked in the day history, not drawn as a quiet day.
- OV-011-e..h states: empty says nothing reported; denied names the refused source; stale reads "last known" with the earlier time; offline reads unavailable.

## 012 Check the history of an effort
- OV-012-a Moments newest first with times (alpha: 17 Dec 14:20, 16 Dec 08:00).
- OV-012-b Each moment carries its cite (`beats[].cite`) as a link.
- OV-012-c The undated moment ("A3 held for the sandbox key", `at: ""`) reads "time not recorded", is marked inferred, and sorts after the dated ones.
- OV-012-d An effort with no moments (Billing) reads "No moments are recorded for this effort yet."
- OV-012-e..h states, source `/api/efforts` `beats`.

## 013 Read the path as rows
- OV-013-a The list has one row per source edge, in source order (`edges[]`).
- OV-013-b Each row names both ends, the label and the cite.
- OV-013-c The unresolved end (Z9) is a row, labelled unresolved.
- OV-013-d A step selected in the graph is selected in the list.
- OV-013-e..h states, source `/api/efforts` `edges`.

## No invented totals
A screen without a source shows unavailable: OV-009-d (next evaluation), OV-008-h (no `0 / 0`), OV-001-h and the offline checks assert it.

## Controls
`MONITOR_SEED_CORRUPT=1` serves wrong numbers (asks emptied, a held step moving, a second effort held, seat3 active, seat2 5h 80, edges and beats reversed, stratum count 6, launchable 4, q3 launchable). Data checks that pass on main must fail under it; result in the E0 report.
