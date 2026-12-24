# Reading a feature's documents

[Roadmap plan](../COMP-ROOM-ROADMAP/plan.md#feature-documents) · [Readiness](readiness.md) · [Backend audit](wave-audit.md)

December 20, 2026 · `codex/feature-files` from `2affdc2e`. All real workspace checks were read-only. The preceding navigation increment was pushed at that revision. Chrome on the local server also passed the shell round trip at 320 and 1,360 px, the independent workspace comparison at 390 px and the Map task check at 390 px.

## Feature evidence

Flow 041 · In the locally served Map at `2affdc2e`, find a SmartMemory feature with both a plan and a linked unit. At 320 and 1,360 px the feature panel showed its ID and entry. Its plan excerpt matched the first 34,641 characters of the 51,010-character source. Press Enter on the linked unit. The unit ID matched. Back restored the same feature ID and its entry. Each walk returned ten successful Map responses. All requests carrying a snapshot ID used the same one per walk. No journal changes were observed. This checks a document and linked work. Initiative and live assignment coverage are tracked separately.

## Files in context

Flow 050 · The older tracker filtered a 5,431-path SmartMemory response by a fixed folder name. The 4,683 paths under the actual features folder missed that prefix. The candidate Files tab queries the configured feature folder directly.

In a full Chrome shell with the candidate files service and the existing local SmartMemory services, search the tracker by code. Open an item, choose Files and press Enter on **Read here** for its plan. At 320, 390 and 1,360 px the text matched the entire local plan. Escape returned focus to the initiating button. An initial visual inspection caught clipped filenames at 320 px. After the panel width and layout changes, the filename, action, tabs and panel toggle all fit within the viewport. All six document requests succeeded. No API writes or journal changes were observed.

The isolated Files component and real HTTP routes also matched plan contents and the Wiki destination path for SmartMemory and Compose at 320 and 1,360 px. Filtering a 789-file feature to no matches showed a distinct message. A live Wiki note match, indexing permissions and source freshness remain separate checks. The file reader works independently.

## Version

A14-F1 · Both reads of `/api/file` answer `version`, the SHA-256 of the text sent ([contract](../COMP-ROOM-LIBRARY/document-read-contract.json)). The reader shows its first 12 signs, as the Roadmap map reader does for the same file. While a document is open, the reader looks at the file again every 20 seconds and when the window gets the focus. A changed file is named as changed, with a button for the newest text. The text on the screen is never exchanged by itself.

With the Wiki off, a document named in an idea, an item, an approval or a journal entry opens in the same reader.

## File service

FI · Run [the feature HTTP test](../../../test/feature-documents.test.js) and [configuration tests](../../../test/config-paths.test.js) in an isolated environment. Select a nested feature, a similarly named folder and a duplicate leaf filename. The scoped response returned only the two paths under the selected folder. An equal-length change returned 409, refresh returned the updated contents and a moved file returned 404. An empty folder was distinguishable from an unavailable one. A relocated root preserved file selection. An external configured folder returned a feature-relative path and the selected text. A preview larger than 1 MiB returned 413. The original unscoped listing remained available. This covers the read contract only.
