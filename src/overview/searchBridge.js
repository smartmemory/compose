// COMP-OVERVIEW-1 (plan section 3): one search. The shell's command palette (Cmd-K) finds the Overview's efforts and
// steps through this bridge: the Overview host publishes the workspace's efforts while it is mounted, the palette reads
// them, and a pick asks the Overview to open that effort or step. A workspace switch remounts the host, which takes its
// own entry back, so one workspace's work never shows in another's search.

// ---- 1. Published work ----------------------------------------------------------------------------------------------
let current = null; // {key, efforts} | null
const subs = new Set();

/** The host publishes its workspace's efforts; returns the undo for its unmount (clears only its own entry). */
export function publishOverviewWork(key, efforts) {
  const entry = { key, efforts };
  current = entry;
  subs.forEach((fn) => fn(current));
  return () => {
    if (current !== entry) return;
    current = null;
    subs.forEach((fn) => fn(current));
  };
}

export function subscribeOverviewWork(fn) {
  subs.add(fn);
  fn(current);
  return () => subs.delete(fn);
}

/** Efforts and steps whose name or ID holds every word of `q`; efforts first, at most `cap` rows. */
export function matchWork(entry, q, cap = 8) {
  const words = String(q ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!entry || !words.length) return [];
  const hit = (...parts) => {
    const hay = parts.filter(Boolean).join(' ').toLowerCase();
    return words.every((w) => hay.includes(w));
  };
  const efforts = [];
  const steps = [];
  for (const e of entry.efforts ?? []) {
    if (hit(e.id, e.name)) efforts.push({ key: entry.key, effort: e.id, step: null, label: e.name, sub: e.id });
    for (const p of e.pieces ?? [])
      if (hit(p.id, p.name, p.unit, p.text)) steps.push({ key: entry.key, effort: e.id, step: p.id, label: p.name, sub: (p.unit || p.id) + ' · ' + e.name });
  }
  return [...efforts, ...steps].slice(0, cap);
}

// ---- 2. Open requests -----------------------------------------------------------------------------------------------
export const OVERVIEW_OPEN_EVENT = 'compose:overview-open';
let pending = null;

/** Ask the Overview to open an effort or step (now if mounted, else on its next mount, once). */
export function requestOverviewOpen(target) {
  pending = target;
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(OVERVIEW_OPEN_EVENT, { detail: target }));
}

export function takeOverviewOpen() {
  const t = pending;
  pending = null;
  return t;
}
