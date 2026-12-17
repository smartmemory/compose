# BUG-COMP-FRAME-FLEET-USAGE-320-1: Fleet Usage is off screen at 320 px

Came from: COMP-OVERVIEW-2 (frame 2301d297). Source: smart-memory-ops units/COMP-OVERVIEW-2/review-frame.md, M4.

Open ?view=sessions or ?view=process at 320 CSS px with all Fleet tools present. I inspected realuse/tip-look-sessions-light-320.png and tip-look-process-light-320.png. Both show a single selector row ending at Sessions against the right edge. Usage is entirely outside the visible row. lib/view-keys.js:224 lists Usage sixth. RoomFrame.jsx:110–118 passes this list to PaneSwitcher.jsx:64–84. The outer shell clips overflow at App.jsx:1579. Whether a gesture can recover the last button is UNPROVEN.

Constrain the selector to the available inline width and wrap the buttons. Assert each button's bounds and keyboard visibility with Usage selected. A page-level scroll-width check misses this failure.

Risk: preconditions=320 px and six available Fleet views | holder=phone user | probability=high in the captured configuration | impact=last destination and its selected state are out of sight
