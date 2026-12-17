# BUG-COMP-FRAME-KEYS-WRONG-SURFACE-1: Keyboard shortcuts change the underlying room and close surfaces out of order

Came from: COMP-OVERVIEW-2 (frame 2301d297). Source: smart-memory-ops units/COMP-OVERVIEW-2/review-frame.md, M2.

In Roadmap Map open All rooms, leave focus on Close and press ]. In a separate run open Cmd-K over the sheet and press Escape. App.jsx:914 does not dismiss the sheet. AllRooms.jsx:55–64 captures Escape ahead of the palette input, checking only expanded popup triggers inside the sheet. PaneSwitcher.jsx:47–60 accepts brackets from any non-text target, including the sheet.

Mounted the candidate AllRooms with seatsDoc=null and the actual Roadmap PaneSwitcher in jsdom. Output was “all-rooms-close” then “] -> [ 'graph' ]”. With a focused outside input recording key delivery, output was “Escape -> [ 'sheet' ]” with no input event. The real palette handles Escape on that input at CommandPalette.jsx:236,267. Route shortcuts to the top surface only and restore its opener. Test the palette as well as the nested alerts case.

Risk: preconditions=sheet open over a project room | holder=keyboard user | probability=medium | impact=unrequested view change or wrong surface closed
