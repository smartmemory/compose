# COMP-INITIATIVE-PATHS: Astra's design recommendation (thread "Compose · UX and navigation", received by s1-chat 2026-12-15 ~18:42 SGT, unedited)

Yes, this belongs in Compose. Show it as soon as the dependency graph is available, before dispatch. Put it in Overview → Dependencies (?view=first&tab=plan), with a short summary on home. Roadmap should open that same view with the selected initiative or milestone in focus. One calculation, one destination.

I recommend a new PLANNED entry, COMP-INITIATIVE-PATHS, depending on COMP-OVERVIEW-1. Prioritize it directly after 1 without waiting for the room redesign. It needs the cross-effort model plus initiative-level plan status, shared-file checks and a target for the path. It can develop alongside 2 where file ownership permits. Keep the current correction brief frozen. This is not an amendment or build authorization.

Current boundary at a846183b: src/overview/Paths.jsx:27–38 and model.js:92–119 lay out one effort by depth. COMP-OVERVIEW-1/plan.md:18–22,47 adds cited cross-effort links and a scoped draft. COMP-OVERVIEW-2/plan.md:21 covers Roadmap navigation. Neither plan promises a concurrency or critical-path calculation. AgentStream.jsx:79–80 shows worker slots during a run, a different question.

First sketch, illustrative only, no live status implied:

```
Dependencies    [All initiatives ▾]    [Target: Release ▾]    [Lanes | Graph | List]
Can start together    API and Docs             Shared review needed later
API     Contract → Integration ─┐
Docs    Guide ─────────────────┴→ Sign-off → Release
Longest remaining chain · 4 steps    Contract → Integration → Sign-off → Release
Next shared blocker    Sign-off needs both Integration and Guide
```

Select a step to see why it can start, what it unlocks, the cited prerequisites and any resource conflict. Show the same groups as a list on phones. All initiatives compares lanes across Studio, Compose and packs. Selecting a target highlights every tied longest unfinished path to it and the common blockers. Keep unrelated work visible separately. With no reliable durations label it "Longest remaining chain (steps)". Reserve a time-based critical path and finish estimate for credible remaining durations.

Separate independent by dependencies from can start together now. Check transitive dependencies, external blockers, current plan state and declared file overlap. Flag unknown scope or conflicting edits. Show people, approvals and seat capacity separately. Same-depth nodes alone are insufficient. Missing links, cycles or stale inputs must qualify the result. Prefer plan step status and show conflicting record status with source and time. No auto-launch.

Use OPS-INITIATIVE-GRAPH-FROM-RECORDS-1/brief-r2.md:14–18 as the comparison for parity. One change I recommend to the retirement timing in COMP-OVERVIEW-1/review-plan-r2.md:22: keep the interim report until Compose reproduces its lane, path and conflict evidence against the same inputs. Landing 1 alone would leave a gap. No files changed.

