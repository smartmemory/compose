# Comparing ideas

[Readiness](readiness.md) · [Ideas plan](../COMP-ROOM-IDEAS/plan.md#matrix-and-analytics) · [Flow register](flows.md) · [Backend audit](wave-audit.md)

## Matrix and analytics

December 20, 2026 · Flow 033 on `codex/idea-analytics`, based on `fcb90e73`. Chrome used an isolated Compose server and the local provider. Two disposable workspaces imported copies of Compose and the [rehearsal conversion of SmartMemory](readiness.md#idea-restoration). No scores were written to the original workspaces.

1. Open Ideas → Matrix, enter full screen and filter to a group. Use the keyboard to score one unscored idea with medium effort and high impact. Select the resulting dot and inspect its detail.
2. Open Analytics. Compare the filtered count with the group and the workspace status, group and source totals with the complete server response. Check that the only write was the score patch.
3. Exit, close the idea, resize from 1400 to 390 pixels and expand Analytics. Exit full screen again. The panel and page stayed within the viewport and the browser reported no script errors.

| Copy | Scored in selected group | Unscored in group | Whole workspace | Included killed |
| --- | ---: | ---: | ---: | ---: |
| Compose | 1 of 8 | 7 | 37 | 1 |
| SmartMemory | 1 of 9 | 8 | 963 | 11 |

All status counts and group and source totals matched. Neither original set supplied a complete score. A separate empty workspace exercised opposite corners, an unscored idea, two long source names sharing a prefix and narrow detail return. [Regression checks](../../../test/idea-metrics.test.js) cover incomplete scores, unknown statuses, missing links and distinct group identities. [Editing checks](readiness.md#editing-an-idea) cover paging and a conflicting score.

This verifies the comparison journey. Flow 038 still needs a trace to the owning roadmap and proof of the destination. A promotion label by itself establishes neither. Remote provider concurrency and deployment acceptance remain separate checks.
