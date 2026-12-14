/**
 * briefingRules.js — COMP-TAB-BRIEFING-1: which efforts lead the Briefing and what folds into "Also moving". Pure, no React.
 * Rule (default by comp-ux-tabs-plan-opus, not owner-set): waits-on-you first, then held, then moving by newest update; at most
 * LEAD_MAX lead. Everything else that is not done (the rest of moving, next, waiting) folds into one "Also moving" line that names it.
 */
export const LEAD_MAX = 4;
export const LEAD_RULE = 'Leading: what waits on you first, then what is held, then what is moving by newest update (at most ' + LEAD_MAX + '). The rest are folded into this line.';
const RANK = { you: 0, held: 1, moving: 2 };

export function splitEfforts(efforts = []) {
  const live = efforts.filter((e) => e && e.state !== 'done');
  const byUpdate = (a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? ''));
  const leadable = live.filter((e) => e.state in RANK).sort((a, b) => RANK[a.state] - RANK[b.state] || byUpdate(a, b));
  const lead = leadable.slice(0, LEAD_MAX);
  const ids = new Set(lead.map((e) => e.id));
  const also = live.filter((e) => !ids.has(e.id)).sort((a, b) => (RANK[a.state] ?? 3) - (RANK[b.state] ?? 3) || byUpdate(a, b));
  return { lead, also };
}

/** The "Done since you looked" sentence when there is nothing to list: always words, never an empty list (N7). */
export function doneEmptyWords(since) {
  if (!since) return 'First visit: there is nothing to compare against yet, so nothing is marked as finished since you looked.';
  let when = since;
  try { when = new Date(since).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }); } catch { /* keep the raw text */ }
  return 'Nothing has finished since you last looked (' + when + ').';
}

export const timeOf = (iso) => { try { return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };
