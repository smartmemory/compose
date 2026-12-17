# BUG-COMP-FRAME-BACK-LOSES-FILTERS-1: Back loses room filters outside Overview

Came from: COMP-OVERVIEW-2 (frame 2301d297). Source: smart-memory-ops units/COMP-OVERVIEW-2/review-frame.md, M3.

In Roadmap Map enter a search, choose a drift filter, switch to Graph and press browser Back. App.jsx:352–355 replaces the Map component. Only Overview stays mounted across view changes at lines 1606–1616. RoadmapMapView.jsx:179–188,244–246,468–476 stores node and expansion in the URL but keeps search and drift in component state.

Executing the Map state initializers for a remount returned “{ target: null, flag: '', text: '' }”. Full Back journey UNPROVEN. RoomFrame.jsx:386–420,433–462 saves a DOM path, text and scroll per view, with no filter state or history entry identity. N6 covers Work only. Give the sixteen screens a shared way to save and restore filters, stable row keys and viewport by workspace and history entry. Requiring future screens to preserve DOM order and button wording would make layout changes break restoration.

Risk: preconditions=filtered room unmounts during navigation | holder=reviewer returning to a record | probability=high on this path | impact=lost filter and potentially wrong row or scroll target
