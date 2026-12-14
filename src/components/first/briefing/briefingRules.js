/**
 * briefingRules.js — COMP-TAB-BRIEFING-1: which efforts lead the Briefing and what folds into "Also moving". Pure, no React.
 * Rule (default by comp-ux-tabs-plan-opus, not owner-set): waits-on-you first, then held, then moving by newest update; at most
 * LEAD_MAX lead. Everything else that is not done (the rest of moving, next, waiting) folds into one "Also moving" line that names it.
 */
export const LEAD_MAX = 4;
export const LEAD_RULE = 'Leading: what waits on you first, then what is held, then what is moving by newest update (at most ' + LEAD_MAX + '). The rest are folded into this line.';
const RANK = { you: 0, held: 1, moving: 2 };

export function splitEfforts(efforts = [], waiting = []) {
  // An ask that is its own effort row is already in "Waiting on you" with its buttons: it is not listed a second time.
  const asked = new Set(waiting.map((w) => w.effort).filter(Boolean));
  const live = efforts.filter((e) => e && e.state !== 'done' && !(e.kind === 'ask' && asked.has(e.id)));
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

/** Fit rules for the shared <Unfold> rows (the shared component stays untouched): a long server line shows two lines, a long wave
 *  keeps its picture inside 320px (the dots shrink; the words beside it still give the exact counts, N2). The full text is one click away. */
export const FIT_CLASS = [
  '[&_[data-testid=effort-visual]>span:first-child]:max-w-[320px]',
  '[&_[data-testid=effort-visual]>span:last-child]:whitespace-nowrap',
  '[&>article>div>span>span>[data-testid=source-cite]]:line-clamp-2',
  '[&>article>button>span:nth-child(2)]:line-clamp-2',
].join(' ');

export const timeOf = (iso) => { try { return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };
