# COMP-ROOM-DAY · Monitor work, decisions and capacity

**Related documents** · [Roadmap](../../../ROADMAP.md) · [Feature record](feature.json) · [Shared design](../COMP-ROOM-ACCEPTANCE/design.md) · [Flow register](../COMP-ROOM-ACCEPTANCE/flows.md) · [Shared navigation](../COMP-OVERVIEW-2/plan.md) · [Work and handoff control](../COMP-ROOM-ACCEPTANCE/control.md)

Keep work and decisions, dependency planning and fleet capacity visible together. Trace a count through Flow, Skyline or Board to its evidence and return.

**[Delivery order](../COMP-ROOM-ACCEPTANCE/wave-audit.md#wave-sequence)** · 1B Understand the current state (003, 040, 002) · 2 Monitor (001, 012, 015, 016, 017, 018, 019, 021, 025, 026, 027, 008, 009, 023) · 3 Control (007).

**[V2.1](../COMP-ROOM-ACCEPTANCE/plan.md#ui-implementation-from-december-21)** · Compare Monitor, Skyline, Trend, Calendar and Flow. Keep Board available and preserve the interval on return.

**V2 functional example** · `monitor/index.html#list/3` in the private 16 December study. See the [access notes](../COMP-ROOM-ACCEPTANCE/design.md#study-access).

**Inventory** · 001, 002, 003, 007, 008, 009, 012, 015, 016, 017, 018, 019, 021, 023, 025, 026, 027, 040

**Inspect first** · `src/components/cockpit/ops/looks/FlowLook.jsx` (existing), `src/components/cockpit/ops/looks/SkylineLook.jsx` (existing)

## Acceptance criteria

- [ ] [Flow 118](../COMP-ROOM-ROADMAP/plan.md#roadmap-history) · Show the time and consequence of the latest relevant roadmap change. Open its dated range without changing the visit baseline.

- [ ] From the work count, find a delivered review that nobody has accepted. Show who acts next, when Compose checks and why an available worker may have nothing assigned. Open the same item by keyboard or conversation without losing the current project or time window.
- [ ] At the existing home address, compare work and decisions, dependency risks and fleet capacity without choosing a landing tab. Open an effort from a count, then a step, brief and report. Back restores the original count and the file position.
- [ ] Switch among Flow, Skyline and Board for the same scope. Inspect a unit in Flow and an hour in Skyline, then find their named records. Preserve status, filters, visible time window and access to the visual key.
- [ ] Compare a day with a week. Expose the baseline used for changes since the last visit. Distinguish missing history from zero events. On a phone, label independent lane scales and open the full chart from a strip.
- [ ] Separate requests for an owner decision from warnings and historical answers. Open the existing decision surface and return to the same item. A preview never answers a request.
  - [x] [Question version, answer receipt and Fleet warning checks](../COMP-ROOM-ACCEPTANCE/verification.md#fleet-warnings-and-owner-questions-on-december-20). Check the remaining execution holds separately.
- [ ] Follow a queue count or spend estimate to Fleet with its time and project scope. Keep stale, unknown, busy and available readings distinct. Preserve the completed Overview redirects.

## Product checks illustrated in the study

- [x] 027 · [Connected record check](../COMP-ROOM-ACCEPTANCE/verification.md#unit-files-on-december-20) · Try `monitor/index.html?inspect=work/0/evidence` in the local study. Open a brief and the latest report at the top of each file. Close the file to restore focus and scroll in the same unit.

## Open checks from the study

- [x] 015 · Live check · Check the return count and drawer against an actual landing after leaving Day. Flag stale results and update the open drawer when fresh data arrives. Escape must restore focus to the count. [Observed behavior](../COMP-ROOM-ACCEPTANCE/verification.md#ten-product-checks)

## Live work views

December 20, 2026. Local Chrome with the SmartMemory index, branch `codex/monitor-views` from `53afabf7`. The read-only browser check blocked preference saves to protect the existing selection.

- [x] 016 and 018. Match every lane, unit and day key across Flow, Skyline and Board for Today and Week. Change lane, inspect a named row, then locate the same record in the chart and searchable list. All three views returned 70 active records for Today and 397 unit-days for Week at 1,360, 390 and 320 pixels. The list included 763 additional quiet units today.
- [x] 017. Inspect a populated hour and open a named record with Enter. The first hour had two records. The open hour used the index reading time. [Hour checks](../../../test/monitor-hours.test.js) cover the midnight boundary, carried records, holds, missing observations and partial hours. The axis uses the current local offset.
- [x] 019 and 020. Select SmartMemory and its main lane for Week. Chrome found 62 chart marks and 204 quiet units at 1,360 and 320 pixels. Open the same record in Board, Flow and Skyline. Verify its URL and panel ID, then Escape back to each mark. Open a separate quiet record. [View checks](../../../test/ui/live-work-look.test.jsx) also cover stale data, unavailable links and a record disappearing on refresh.

This checks the unit-day displays. The source is lane stamps. A running lane state alone cannot establish that a job is still active. Attempt reconciliation, independent lane scales and historical coverage remain separate checks.

## Returning to Day

On December 20 a disposable queue and a running local index reproduced the warm cache error. The [route regression](../../../test/process-routes.test.js) advances a controlled server clock through a 3 second return and a 123 second return. It reads the updated queue concurrently and checks that a repeat uses the same snapshot. In Chrome, leave Day for Fleet, record a landing after two seconds and return without restarting the server. The count and drawer showed one matching unit. Escape returned focus to the count. The same unit appeared on switching to the 320 px phone layout. This verifies 015 with a temporary queue. It does not authorize changes to a live queue.

- 021 · The local ribbon served 21 lanes for both the six hour and three day windows. Back moved to history and Now restored live mode. [Lane rendering](../../../test/ui/day-ribbon.test.jsx) checks work, wait, missing stamps and timing marks. [Range tests](../../../test/ui/ribbon-range.test.jsx) cover stepping, rescaling and restoration.
- 025 and 026 · At 320 px the same [live views](#live-work-views) remain available. Open Week, then Compare days. The seven rows represent unit days with stamps, landings and current open work without a stamp. Historical open counts are unknown. The table follows the chart filters. Scrolling keeps the table below the chart.
- 028 · Against the local hourly API, each of nine closed times and amounts matched its source in Chrome. The current hour had a separate unfilled slot. Escape returned to the meter. [Meter tests](../../../test/ribbon-meter-cards.test.js) distinguish missing amounts from zero.
- 076 · Day and Fleet → Ops → Live work returned the same 397 weekly unit-day keys. Switching from Ops to Stratum and pressing Back restored Week. The saved address retains a chosen view, lane and list without applying them in an unrelated room.
