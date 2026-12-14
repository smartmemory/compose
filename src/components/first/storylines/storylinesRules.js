/**
 * storylinesRules.js — COMP-TAB-STORYLINES-1: the pure rules of a strip (no React, so the tests read them straight).
 *   - a moment's time and its words always travel together (S1); no time recorded is said in words, never left blank
 *   - the newest moment is largest and older ones fade by age (a mask, not cut text)
 *   - a moment belongs to a piece only when the moment's own text names the piece's unit, id or name (derived, never guessed)
 */

/** Opacity by age, newest first; the ghost "next" is never faded. */
export const AGE_OPACITY = [1, 0.78, 0.58, 0.44, 0.34, 0.28];
export const opacityFor = (ageFromNewest) => AGE_OPACITY[Math.min(Math.max(ageFromNewest, 0), AGE_OPACITY.length - 1)];

const pad = (n) => String(n).padStart(2, '0');

/** "18:38" for today, "Dec 13, 18:38" for an earlier day, "time not recorded" when the source gave none. */
export function timeWords(at, now = new Date()) {
  const d = at ? new Date(at) : null;
  if (!d || Number.isNaN(d.getTime())) return 'time not recorded';
  const hm = pad(d.getHours()) + ':' + pad(d.getMinutes());
  const same = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  if (same) return hm;
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ', ' + hm;
}

/** Ledger beats carry "by: text"; the by-prefix is the writer, kept for the hover, dropped from the caption. */
export function captionOf(beat) {
  const t = String(beat?.text ?? '');
  const m = t.match(/^([A-Za-z0-9_.-]{1,40}): (.+)$/s);
  return m ? m[2] : t;
}

const esc = (s) => String(s).replace(/[.*+?^$()|[\]\\{}]/g, '\\$&');
export function beatNamesPiece(beat, piece) {
  const t = String(beat?.text ?? '');
  const keys = [piece?.today?.unit, piece?.id, piece?.name].filter((k) => typeof k === 'string' && k.length >= 3);
  return keys.some((k) => new RegExp('(^|[^A-Za-z0-9])' + esc(k) + '([^A-Za-z0-9]|$)', 'i').test(t));
}
/** The piece a beat belongs to (id) or null. */
export const pieceOfBeat = (beat, pieces = []) => pieces.find((p) => beatNamesPiece(beat, p))?.id ?? null;
/** The newest beat that names a piece: its time chip (layer 1). null when no moment names it. */
export function pieceTime(piece, beats = []) {
  const hit = [...beats].reverse().find((b) => beatNamesPiece(b, piece));
  return hit ? hit.at ?? null : undefined;
}

/**
 * What a strip draws: the moments newest last, never an empty strip. A quiet effort shows its last moment (its own
 * line, with the effort's updatedAt time) and says so; with no time at all it says "no moment recorded".
 */
export function momentsOf(effort) {
  const beats = effort.beats ?? [];
  if (beats.length) return { quiet: false, items: beats.map((b) => ({ at: b.at ?? null, text: captionOf(b), full: b.text, kind: b.kind ?? 'moving', cite: b.cite ?? null, raw: b })) };
  const line = effort.line?.text ?? effort.name;
  return { quiet: true, items: [{ at: effort.updatedAt ?? null, text: line, full: line, kind: effort.state === 'held' ? 'held' : effort.state === 'done' ? 'done' : 'moving', cite: effort.line?.cites?.[0] ?? null, raw: null }] };
}

/** At rest only the efforts that need a look: waiting on you, held, moving (at most SHOWN_MAX). The rest are one step away, named. */
export const SHOWN_MAX = 6;
const LIVE = new Set(['you', 'held', 'moving']);
export function splitEfforts(efforts = []) {
  const list = efforts.filter((e) => e.kind !== 'ask');
  const live = list.filter((e) => LIVE.has(e.state));
  return { shown: live.slice(0, SHOWN_MAX), more: [...live.slice(SHOWN_MAX), ...list.filter((e) => !LIVE.has(e.state))] };
}
/** "Also: A, B, C and 40 more" (N1: a count never stands without names beside it). */
export function moreWords(more, n = 2) {
  const names = more.slice(0, n).map((e) => e.name);
  const rest = more.length - names.length;
  return 'Also: ' + names.join(', ') + (rest > 0 ? ' and ' + rest + ' more' : '');
}
