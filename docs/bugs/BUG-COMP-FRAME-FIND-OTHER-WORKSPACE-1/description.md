# BUG-COMP-FRAME-FIND-OTHER-WORKSPACE-1: Find work still exposes A while the header names B

Came from: COMP-OVERVIEW-2 (frame 2301d297). Source: smart-memory-ops units/COMP-OVERVIEW-2/review-frame.md, H1.

Switch from A to B and delay the switch response. Press Cmd-K and type a unique A title. App.jsx:733–739 changes the visible name before the request settles. Lines 914, 1477–1483 and 1789–1793 leave search enabled. src/components/vision/shared/CommandPalette.jsx:59,103–110,131–145 uses the existing store without checking its workspace. All rooms also mounts another status and alert surface at App.jsx:1815–1821 while the header suppresses those controls.

Probe input to the extracted onSearch callback and item matcher was switching={name:'B',phase:'asking'}, items=[{id:'a',title:'A-only item'}], q='a-only'. Output included paletteOpen: true and matchedItems: [{id:'a',label:'A-only item',…}]. N10's passive samples miss this interaction. Close existing overlays and guard both shortcuts and header paths until the records belong to B. Preserve A on a confirmed refusal.

Risk: preconditions=A has records and B is pending | holder=workspace switcher | probability=high during a slow switch | impact=private A titles and selections accessible under B

Filed, not holding: internal Compose v1, owner 2026-12-17
