/** firstCss.js — COMP-EFFORTS-UNFOLD-1: the rewrite fade the Decisions list needs (Tailwind has none). COMP-OVERVIEW-1 retired the unfold. */
export const FIRST_CSS = `
@keyframes first-rewrite { from { opacity: 0.15; } to { opacity: 1; } }
.first-rewrite { animation: first-rewrite 600ms ease-out; }
@media (prefers-reduced-motion: reduce) { .first-rewrite { animation: none; } }
`;
