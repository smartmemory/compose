/** firstCss.js — COMP-EFFORTS-UNFOLD-1: the few keyframes the first screen needs (Tailwind has no unfold or rewrite). */
export const FIRST_CSS = `
@keyframes first-unfold { from { opacity: 0; max-height: 0; transform: translateY(-4px); } to { opacity: 1; max-height: 1200px; transform: none; } }
@keyframes first-rewrite { from { opacity: 0.15; } to { opacity: 1; } }
.first-layer { animation: first-unfold 180ms ease-out; overflow: hidden; }
.first-rewrite { animation: first-rewrite 600ms ease-out; }
@media (prefers-reduced-motion: reduce) { .first-layer, .first-rewrite { animation: none; } }
`;
