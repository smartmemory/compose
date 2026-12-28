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

## Promotion destinations

December 20, 2026 · Flow 038 on `codex/idea-outcomes`, based on `1e056983`. The [matrix and analytics checks](#matrix-and-analytics) cover the source and group bars, current status and full workspace denominator. The following checks cover the promoted subset.

1. In a disposable enrolled project, capture a new idea in mobile Chrome. Preview its destination and confirm adding it to the backlog. Open Ideas → Analytics in the same workspace. Choose **Check roadmap links** with the keyboard. The server received one roadmap read. One of one promoted ideas linked both ways.
2. Assign the qualified feature to a child in the temporary parent's membership and recheck. The destination link disappeared. The original idea stayed available under **Only show promotions needing review**. List the record explicitly as parent integration work and recheck. The feature link returned. Open feature detail and follow its idea link back to the same workspace and handle. The check and navigation made no writes. Both 390 and 1360 px layouts showed the qualified destination.
3. Import the same two isolated copies used above into a disposable enrolled workspace without original promotion receipts. Six of 37 Compose records and 148 of 963 SmartMemory records had a promoted status. Expand all review rows at 390 px. Every one retained its idea link and none linked to a feature on that unrelated roadmap. These are counts for the copies. The exercise does not measure missing features in production.

[Resolver tests](../../../test/idea-outcomes.test.js) cover identical short codes across projects, changed workspaces, aliases, conflicting sources, one-way links and unclassified parent work. [Historical claims](readiness.md#promotion-claims) are separate. This view compares current records with a dated roadmap reading. It cannot establish the order of earlier decisions, delivery or an outcome after release. Remote provider acceptance remains open.

## Capture and find an idea

December 20, 2026 · Flows 032, 037 and 113 on `codex/idea-lookup`, based on `ff75353f`. Chrome used separate 390 px and 1360 px contexts, an isolated enrolled workspace, an HTTP server and a local store. Repeat with distinct words in each field and a second unrelated idea.

1. On the phone layout, capture an idea with a tag, group, source, author and open question. On desktop, clear a search with no matches. Search by author, part of the question, source, group and ID separately. Each found the captured idea alone. Combine tag and status, open the card by keyboard and compare the five fields with the original submission.
2. Choose P1, add a comment and close detail. Clear the previous filters. The combination of a word from the comment and P1 returned the same card. Read the two records over HTTP, stop the server and start a new process against the same workspace.
3. Compare both API records including their revisions with the earlier reading. They were identical. In a new phone context clear an empty result and search the comment with P1 selected. One card appeared with a discussion match. The detail retained source, author, question and comment. Changing to P2 updated the stored rank and left the discussion identical.

In a second check, filter each [workspace copy](#matrix-and-analytics) by every board status. All seven filters agreed with the API. Compose had 36 non-killed ideas including one in Other. SmartMemory had 952, including 19 in Other, three parked and one on hold. Each board also located a known source without writing anything. The killed list remains separate.

See [search tests](../../../test/idea-search.test.js), [capture recovery](readiness.md#capture-recovery), [comment retries and conflict handling](readiness.md#editing-an-idea) and [mobile approval](readiness.md#mobile-promotion). Phone checks used Chrome on the same computer. They do not verify remote provider persistence, pairing on a physical phone, production data cleanup or live writes.
