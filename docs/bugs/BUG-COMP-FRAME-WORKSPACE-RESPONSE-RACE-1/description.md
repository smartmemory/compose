# BUG-COMP-FRAME-WORKSPACE-RESPONSE-RACE-1: A late workspace response can change the request identity after a newer switch

Came from: COMP-OVERVIEW-2 (frame 2301d297). Source: smart-memory-ops units/COMP-OVERVIEW-2/review-frame.md, H2.

Start A to B, hold B's GET /api/workspace after its POST succeeds, then switch to C and finish C before releasing B. ProjectSwitchPopover.jsx:90,110 permits another request. App.jsx:745–753 checks the token around refreshWorkspace, but src/contexts/WorkspaceContext.jsx:39–46 already publishes both the request ID and context before the second check. The cancellation flag tests provider lifetime only. App.jsx:697–700 supplies that context to embedded tools.

Running the actual provider assignment block with responses C then B and the provider still mounted printed “header=C response=C context=C requestId=C” then “header=C response=B context=B requestId=B”. The header was held fixed in this probe. Separately, executing App.jsx:773,782–786 with no previous stamp, snapshotWorkspace=null and composeWorkspace.id=B printed “unstamped snapshot -> switching null” and “epoch 1”. Missing evidence unlocks the room. The full network interleaving is UNPROVEN.

Serialize switches or check the generation before publishing any workspace result, including the initial read. Verify the returned root against the accepted switch and require a current matching record stamp before unlocking. Clear the stamp on disconnect. Keep failure and Retry available.

Risk: preconditions=overlapping refreshes or a first switch before hydration | holder=multi-project user | probability=medium with delayed reads | impact=project label, embedded host and subsequent requests can refer to different workspaces

Filed, not holding: internal Compose v1, owner 2026-12-17
