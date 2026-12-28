# Integrate tools by task

[Roadmap record](feature.json) · [Room acceptance](../COMP-ROOM-ACCEPTANCE/readiness.md)

This note reconstructs the design from the imported November decision. Compose provides the context for a task. Each app keeps its own routes and data authority. Selecting a feature should narrow related runs, delivery gates and documents without changing a separate window's selection.

| Task | Entry in Compose | Standalone behavior to preserve |
| --- | --- | --- |
| Plan | Roadmap and dependency map | Cadence can inspect a chain independently |
| Build | Workflow authoring and run detail | Stratum owns workflow definitions and saves |
| Review | Gate inbox and attention queue | Each source retains its approval checks |
| Monitor | Fleet, lanes and active sessions | Cadence remains usable without a Compose workspace |
| Read or publish | Library and Wiki | Wiki addresses cover ideas, notes and all lifecycle documents |

Keep the source visible on detail views. An unavailable package needs a clear explanation and a return path. Keep existing direct links, mobile fallbacks and source-specific tools until the equivalent task has been verified in both layouts. Verify the host boundary in [host design](../COMP-SUBAPP-HOST-1/design.md).
