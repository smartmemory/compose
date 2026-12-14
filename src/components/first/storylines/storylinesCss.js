/** storylinesCss.js — COMP-TAB-STORYLINES-1: the few rules a strip needs that Tailwind has no word for (mask fade, clamp, slide-in). Tokens only. */
export const STORYLINES_CSS = `
.sl-track { display: flex; align-items: center; justify-content: flex-end; min-width: 0; overflow: hidden; position: relative;
  -webkit-mask-image: linear-gradient(90deg, transparent 0, #000 72px); mask-image: linear-gradient(90deg, transparent 0, #000 72px); }
.sl-track::before { content: ""; position: absolute; left: 0; right: 0; top: 50%; height: 1px; background: linear-gradient(90deg, transparent, hsl(var(--border)) 20%); }
.sl-beat { position: relative; flex: none; max-width: 15rem; margin-left: 0.75rem; padding: 0.4rem 0.7rem; border-radius: 0.6rem; text-align: left; background: hsl(var(--background)); transition: opacity 600ms ease; }
.sl-beat:hover, .sl-beat:focus-visible { background: hsl(var(--muted)); opacity: 1 !important; }
.sl-beat .sl-cap { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: break-word; line-height: 1.3; font-size: 12.5px; }
.sl-beat.sl-latest { max-width: 21rem; padding: 0.55rem 0.9rem; background: hsl(var(--muted) / 0.6); }
.sl-beat.sl-latest .sl-cap { font-size: 16px; font-weight: 600; letter-spacing: -0.01em; }
.sl-beat.sl-ghost { background: transparent; box-shadow: inset 0 0 0 1px hsl(var(--border)); border-style: dashed; }
.sl-vis { display: flex; flex-wrap: wrap; align-items: center; gap: 0.15rem 0.5rem; min-width: 0; max-width: 100%; }
.sl-vis > * { max-width: 100%; flex-wrap: wrap; row-gap: 2px; }
.sl-vis [data-state] { flex: none; }
.sl-clamp1 { display: -webkit-box; -webkit-line-clamp: 1; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: break-word; }
.sl-clamp2 { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: break-word; }
.sl-mark { position: absolute; left: -5px; top: 50%; width: 9px; height: 9px; border-radius: 9999px; transform: translateY(-50%); }
@keyframes sl-enter { from { opacity: 0; transform: translateX(48px); } to { opacity: 1; transform: none; } }
.sl-enter { animation: sl-enter 600ms ease-out; }
@media (prefers-reduced-motion: reduce) { .sl-enter { animation: none; } }
`;
