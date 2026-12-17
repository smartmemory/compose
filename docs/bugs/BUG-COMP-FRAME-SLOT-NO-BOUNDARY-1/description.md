# BUG-COMP-FRAME-SLOT-NO-BOUNDARY-1: Header and sidebar failures now take down the whole room

Came from: COMP-OVERVIEW-2 (frame 2301d297). Source: smart-memory-ops units/COMP-OVERVIEW-2/review-frame.md, M6.

Trigger a render exception in the Projects panel or Status control while editing a room. UNPROVEN at runtime. On main App.jsx:1486–1539,1562–1642 isolates those failures. The candidate header boundary at App.jsx:1570–1572 wraps only SecurityBanner. RoomFrame.jsx:83–97 renders Header and RoomPanel outside the room boundary at App.jsx:1616. The remaining SafeModeBoundary at App.jsx:169–209,236–243 replaces the app with AgentStream and Retry. This regresses flow 107 and makes every new panel responsible for keeping the entire app alive.

Restore local recovery around header and contextual panel slots and verify a failing slot leaves the current editor mounted and usable.

Risk: preconditions=one header or context component throws during render | holder=person editing any room | probability=low | impact=whole room unmounts and unsaved local state may be lost

inferred, not reproduced
