# COMP-V21-PORTFOLIO

[Design](design.md) · [Roadmap](../../../ROADMAP.md) · [Parent](../COMP-V21-2/plan.md)

1. [x] Extend the existing local GET /api/units/index projection in lib/unit-milestones.js (existing) with bounded optional display fields. Preserve workspace and timestamp checks.
2. [x] Build a common, read-only projection in src/overview/monitor/portfolio.js (new). Verify distinct records, uncertain ownership, multiple milestones and conflicting evidence.
3. [x] Integrate Portfolio, expandable Landscape and Command center in src/overview/monitor/ActivityProfile.jsx (existing) and ProductMonitor.jsx (new). Keep product and state when switching, inspect records and daily activity, preserve original links.
4. [x] Exercise the local interface at 1280 × 720, confirm scope and navigation, run test/monitor-portfolio.test.js (new) and existing interval and index checks. Record results in report.md (new).
