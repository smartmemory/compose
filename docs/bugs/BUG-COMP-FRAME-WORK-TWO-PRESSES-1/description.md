# BUG-COMP-FRAME-WORK-TWO-PRESSES-1: Returning to Work takes two presses on phones

Came from: COMP-OVERVIEW-2 (frame 2301d297). Source: smart-memory-ops units/COMP-OVERVIEW-2/review-frame.md, M5.

N4 and N18 require one press at narrow widths. For ?view=day at 320 px, reading realuse/tip-nav-light-320-n1,n2,n4,n12.json gives n4-day “presses”: “Navigation, Work”. The same output appears for all six tested rooms. realuse/nav.mjs:29 labels the route based on width. The screenshot tip-look-day-light-320.png and room-frame.css:16–19 show why the rail action requires opening Navigation. RoomFrame.jsx:83–85,100 and Overview.jsx:279–295 supply no direct Work control in the collapsed header.

Keep Navigation collapsed and expose Work directly. If two presses are acceptable, Astra should explicitly revise N4 before counting this as passed.

Risk: preconditions=collapsed rail | holder=phone or tablet user | probability=certain on the documented path | impact=extra step on the required primary return journey
