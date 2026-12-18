# COMP-MONITOR-SLICE-EXP-1: is the data right (reviewer list)

Seed: `e2e/monitor-slice/fixtures/efforts.json` and `fleet.json`, served unchanged by `seed-server.mjs`. Every figure below is recomputed from them by hand (or by the one-liner in section 1); a screen figure that does not equal it is wrong data.

## 1. Recompute from the seed
| Screen figure | Source (file, field) | By hand | Seed value |
|---|---|---|---|
| Decisions awaiting me | efforts.json `waiting[]` | count | 1 |
| Held efforts | `efforts[].state == "held"` | count | 1 (Checkout redesign) |
| Held steps | `efforts[].pieces[].state == "held"` | count over all efforts | 1 (A3 Payment step) |
| Effort state counts | `efforts[].state` | group | held 1, moving 1, done 1, you 1 |
| Step attempt | `pieces[].today.unit` | read | A3 -> U-A3 |
| Seat remaining windows | `seats.bars[].fiveH.left`, `.sevenD.left` (status active, number present) | read | seat1 62/40, seat2 8/75; seat3 retired (not counted); seat4 uncertain (no figures) |
| Binding limit | smallest `left` over active seats and both windows | min | seat2 5h 8 |
| Seat read time | `asOf` | UTC | 18 Dec 10:00 |
| Slots used / total | fleet.json `sources.stratum.value` | read | 3 / 8 |
| Busy sessions | `sm_status.value.sessions.value[].busy` | count true | 2 |
| Open jobs | `sm_status.value.jobs.value` | length | 5 |
| Launchable | `cadence.value.readiness.launchable` | read (cross-check count of `ready[].decision == launchable`) | 2 |
| Blocked | `cadence.value.ready[].decision == blocked` | count | 2 |
| Blocker text | `ready[].blocker` | verbatim | "waits on the sandbox key", "waits on your decision" |
| Decision time | `cadence.value.generatedAt` | UTC | 18 Dec 09:59 |
| Next evaluation | no field in the source | none | unavailable (never a time) |
| Edges | efforts.json `edges[]` | list in order | A1>A2, A2>A3, A2>A4, A4>ghost:Z9 (`after`) |
| Needed first / unlocks of A2 | edges where `to`/`from` = A2 | filter | needs A1; unlocks A3, A4 |
| Unresolved ends | edge ends not among `pieces[].id` | set difference | ghost:Z9 |
| History (alpha) | `efforts[0].beats[]` sorted by `at` descending, empty `at` last | sort | 17 Dec 14:20 A2 started; 16 Dec 08:00 A1 landed; undated: A3 held for the sandbox key |
| History (billing) | `beats[]` | empty | "No moments are recorded for this effort yet." |
| Citations | `beats[].cite`, `edges[].cite`, `pieces[].line.cites` | verbatim | e.g. ledger:2026-12-16:alpha1, wave:alpha#A2 |
| Source read times | `sources.*` plus `asOf` | read | one per source; a source absent from `sources` is "not covered" |

## 2. Rules for judging
1. Totals come only from the records above; a screen with no record shows unavailable, never zero.
2. Held, retired and uncertain seats are never added into a total.
3. A stale reading shows its own read time, not "now".
4. A moment with no date is never given one; it reads "time not recorded".
5. Run the check suite against `MONITOR_SEED_CORRUPT=1`: every data check that passes with the right seed must fail there.
