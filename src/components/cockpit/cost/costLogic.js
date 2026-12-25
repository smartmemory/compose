/**
 * costLogic.js — pure helpers for the one cost meter (COMP-COCKPIT-COST-METER-1). No React imports.
 *
 * Input is GET /api/usage/seats `seats.value.seats` (usage_watch, one row per account) plus `fleetSpend(...)`
 * (the sm_status ceiling and spend panels). Every number the meter prints goes through `fmtPct`, so Home and
 * Usage cannot round the same seat two ways.
 */

import { QUOTA_AGE_MS } from '../../../overview/seats.js';
import { notReadWords } from '../../../lib/sourceWords.js';

/** The one rounding: an integer percent, `—` for null/NaN. */
export function fmtPct(v) {
  return typeof v === 'number' && Number.isFinite(v) ? `${Math.round(v)}%` : '—';
}

/** Minutes/hours/days until an ISO reset, `reset` once it has passed, `—` when unknown. */
export function resetIn(iso, now) {
  if (!iso) return '—';
  const mins = Math.round((Date.parse(iso) - now) / 60_000);
  if (!Number.isFinite(mins)) return '—';
  if (mins <= 0) return 'reset';
  return mins < 60 ? `${mins}m` : mins < 2880 ? `${(mins / 60).toFixed(1)}h` : `${Math.round(mins / 1440)}d`;
}

/**
 * How a window's reading stands: null when it is current, else the words that go beside its number ("old, read 33m ago").
 * Old is what the reader says itself (`old`, status `stale`) or a reading past the same ten minutes the Overview allows. A reading
 * whose window has reset since is old too. A row that carries no reading time says nothing about its age, so it gets no mark.
 */
export function readingMark(w, now) {
  if (!w || typeof w.used_pct !== 'number') return null;
  const seen = Date.parse(w.observed_at);
  const reset = Date.parse(w.resets_at);
  const ago = Number.isFinite(seen) && seen <= now ? Math.round((now - seen) / 60_000) : null;
  const old = w.old === true || w.status === 'stale' || (ago !== null && (now - seen > QUOTA_AGE_MS || reset <= now));
  if (!old) return null;
  if (ago === null) return 'old, read time unknown';
  return `old, read ${ago < 60 ? `${ago}m` : ago < 2880 ? `${Math.round(ago / 60)}h` : `${Math.round(ago / 1440)}d`} ago`;
}
/** One mark for a whole seat: the shorter window first, since that one goes out of date first. */
export const seatMark = (s, now) => readingMark(s?.five_h, now) ?? readingMark(s?.seven_d, now);

export const FIVE_H_ONLY = 'Team seats are 5h-only';

/**
 * The API-credit part of a line, from the server's one reader (`GET /api/usage/credit`, api_credit.py). `credit` is
 * `{value, error}` or null while the call is pending. A null balance is "balance not set" and `hold` is "API billing on
 * hold", never $0.
 */
export function creditValue(credit) {
  if (!credit) return 'reading…';
  if (credit.error || !credit.value) return notReadWords(credit.error);
  const { balance_usd: bal, hold } = credit.value;
  const money = typeof bal === 'number' && Number.isFinite(bal) ? `$${Math.round(bal).toLocaleString('en-US')} left` : 'balance not set';
  return hold === true ? `${money} · API billing on hold` : money;
}
export const apiCreditText = (credit) => `API credit: ${creditValue(credit)}`;
export const DOLLARS_PER_SEAT_NOTE = 'Dollars per seat: not recorded';
export const RETIRED_NOTE = (n) => `${n} retired seat${n === 1 ? '' : 's'} hidden`;

/** "as of 14:05 (3m ago)" from the seats reader's `generated_at`; `as of —` when it printed none. */
export function asOfText(iso, now) {
  const ms = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(ms)) return 'as of —';
  const d = new Date(ms);
  const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const ago = Math.max(0, Math.round((now - ms) / 60_000));
  return `as of ${hhmm} (${ago}m ago)`;
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const cut = (arr, n) => ({ shown: arr.slice(0, n), more: Math.max(0, arr.length - n) });
export const LAST_HOUR_SHOWN = 3;

export const CODEX_DAILY_NOT_REPORTED = 'Codex daily: not reported';
/** A Codex account is known by its vendor (or, for an older body, by carrying `codex_daily`), never by the daily block alone. */
export const isCodexAccount = (s) => s?.vendor === 'codex' || Boolean(s?.codex_daily);

/**
 * Pure: the meter's data lines. Retired seats are counted, never listed as rows. A Codex account (`vendor: codex`) is the
 * Codex line (points against the cap in its `codex_daily` block; a missing block reads "not reported"), every other row is a seat line.
 */
export function meterRows(seats, spend, now) {
  const all = Array.isArray(seats) ? seats : [];
  const retired = all.filter((s) => s.retired === true);
  const active = all.filter((s) => s.retired !== true);
  const codexRow = active.find(isCodexAccount);
  const seatLines = active.filter((s) => !isCodexAccount(s)).map((s) => ({
    id: s.id,
    label: s.label,
    five: { pct: fmtPct(s.five_h?.used_pct), n: num(s.five_h?.used_pct), reset: resetIn(s.five_h?.resets_at, now), old: readingMark(s.five_h, now) },
    seven: s.seven_d?.status === 'missing'
      ? { fiveOnly: true, text: FIVE_H_ONLY }
      : { fiveOnly: false, text: fmtPct(s.seven_d?.used_pct), n: num(s.seven_d?.used_pct), reset: resetIn(s.seven_d?.resets_at, now), old: readingMark(s.seven_d, now) },
  }));
  const fable = active.filter((s) => s.fable).map((s) => ({
    id: s.id,
    label: s.label,
    text: s.fable.used_pct === null ? 'no reading' : fmtPct(s.fable.used_pct),
    n: num(s.fable.used_pct),
    capN: num(s.fable.cap_pct),
    paceN: num(s.fable.pace_pct),
    reset: resetIn(s.fable.resets_at, now),
    cap: s.fable.cap_pct === null ? null : fmtPct(s.fable.cap_pct),
    over: s.fable.over_cap === true,
  }));
  const codex = codexRow ? {
    label: codexRow.label,
    pts: typeof codexRow.today_pts === 'number' ? codexRow.today_pts : null,
    reported: Boolean(codexRow.codex_daily),
    cap: codexRow.codex_daily ? codexRow.codex_daily.cap_pct : null,
    state: !codexRow.codex_daily ? 'not reported' : codexRow.codex_daily.off ? 'cap off' : codexRow.codex_daily.state ?? '—',
    off: codexRow.codex_daily?.off === true,
    // F2: the Codex row's own windows, when the reader carries them (null n renders the "n/a" track).
    five: { n: num(codexRow.five_h?.used_pct), reset: resetIn(codexRow.five_h?.resets_at, now), old: readingMark(codexRow.five_h, now) },
    seven: { n: num(codexRow.seven_d?.used_pct), reset: resetIn(codexRow.seven_d?.resets_at, now), old: readingMark(codexRow.seven_d, now) },
  } : null;
  const hour = spend && Array.isArray(spend.spend?.rows) ? { ...cut(spend.spend.rows, LAST_HOUR_SHOWN), all: spend.spend.rows } : null;
  return { seats: seatLines, fable, codex, retired: { count: retired.length, names: retired.map((s) => s.label) }, hour };
}

/** COMP-COCKPIT-MONEY-COMPACT-1 (the bars layout): "Claude Team seat 2" -> "s2"; any other label is kept as is. */
export function shortSeat(label) {
  const m = /seat\s*(\d+)/i.exec(String(label ?? ''));
  return m ? `s${m[1]}` : String(label ?? '');
}

/** Bar fill width, 0-100: `n` as a share of `of` (default 100). `null` when there is no reading. */
export function fillPct(n, of = 100) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return null;
  const cap = typeof of === 'number' && of > 0 ? of : 100;
  return Math.min(100, Math.max(0, (n / cap) * 100));
}

/** "$   14.89  s1-chat" (the spend panel's row) -> "s1-chat $14.89". An unrecognised row is returned trimmed. */
export function sessionChip(row) {
  const m = /^\$\s*([\d,.]+)\s+(.+)$/.exec(String(row).trim());
  return m ? `${m[2]} $${m[1]}` : String(row).trim();
}

/**
 * COMP-COCKPIT-MONEY-COMPACT-1 F2: one pair per seat, left = 5h used %, right = overall weekly (7d) used % (was Fable, see below), both on the same 0-100 height
 * scale. `fable` rows join their seat by id. The weekly tick sits at the pace line (`pace_pct`) or, when the reader prints none, at a
 * cap below 100. Pure; the view only draws what this returns.
 */
export function seatPairs(rows) {
  // COMP-UI-DROP-FIRST-1 item 2 (audit #44): the weekly bar is the seat's OVERALL 7d meter, not the Fable meter. Seats are
  // placed and moved on the overall meter (rules/budget.md, OWNER 2026-11-15); the Fable bar once showed seat 4 at 62 while its
  // overall 7d was 100. The overall reading carries no pace line, so there is no tick; the bar turns red at 100.
  return rows.seats.map((s) => {
    const seven = s.seven;
    return {
      id: s.id, label: s.label, name: shortSeat(s.label), seven,
      five: { n: s.five.n, pct: s.five.pct, reset: s.five.reset, old: s.five.old ?? null },
      week: seven && !seven.fiveOnly
        ? { n: seven.n ?? null, pct: seven.text, reset: seven.reset, old: seven.old ?? null, over: false, cap: null, capN: 100, tick: null }
        : null,
    };
  });
}
