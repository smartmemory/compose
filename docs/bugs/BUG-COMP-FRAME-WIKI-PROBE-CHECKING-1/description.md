# BUG-COMP-FRAME-WIKI-PROBE-CHECKING-1: A failed Wiki probe leaves Checking on screen indefinitely

Came from: COMP-OVERVIEW-2 (frame 2301d297). Source: smart-memory-ops units/COMP-OVERVIEW-2/review-frame.md, M1.

Open ?view=wiki with Wiki linked and let both availability reads fail. src/components/cockpit/useWikiTab.js:30–44 leaves the first failure unknown and marks a failed recheck recheckFailed. App.jsx:519–521,1617–1619 intercepts both before WikiView.jsx:306–315 can explain the failure. src/overview/RoomFrame.jsx:320–332 offers actions only for a definitive no. useOpsStatusIndex.js:10–19 also discards an exhausted unknown result.

Local input to checkAvailability was a data URL containing invalid JSON with retryMs=0. Rendering the resulting state through toolState and ToolGate printed “unknown Checking whether Wiki is available… 0” where 0 is the button count. Distinguish a pending request from exhausted retries and offer Retry and Back for both failed reads and unavailable tools.

Risk: preconditions=availability endpoint fails twice | holder=person following a tool link | probability=medium during outages | impact=indefinite wait and loss of the prior workspace recheck explanation
