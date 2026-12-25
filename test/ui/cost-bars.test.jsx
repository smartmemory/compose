/**
 * cost-bars.test.jsx — COMP-COCKPIT-MONEY-COMPACT-1: the compact money block (`CostMeter bars`). ONE row table; each row renders the
 * meter over fixed seat/spend rows and a fixed `now`, then reads what a person would see (text, bar state, hover).
 */
import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import CostMeter from '../../src/components/cockpit/cost/CostMeter.jsx';

const NOW = '2026-11-01T12:00:00Z';
const at = (min) => new Date(Date.parse(NOW) + min * 60_000).toISOString();
const seat = (n, five, mins, fable) => ({
  // COMP-UI-DROP-FIRST-1: the weekly bar reads the overall 7d meter, so each seat's overall 7d carries the numbers the Fable
  // fixture used (a seat with no weekly numbers stays 5h-only).
  id: `seat${n}`, label: `Claude Team seat ${n}`, five_h: { used_pct: five, resets_at: at(mins) },
  seven_d: fable ? { used_pct: fable.used, resets_at: at(fable.mins), status: 'ok' } : { used_pct: null, resets_at: null, status: 'missing' },
  fable: fable ? { used_pct: fable.used, cap_pct: fable.cap, over_cap: fable.over === true, resets_at: at(fable.mins) } : undefined,
});
const SEATS = [
  seat(1, 70, 27, { used: 9, cap: 100, mins: 6 * 1440 }),
  seat(2, 100, 90, { used: 29, cap: 100, over: true, mins: 2470 }),
  seat(3, 23, 100, { used: 70, cap: 70, over: true, mins: 6 * 1440 }),
  seat(4, 17, 100, { used: 53, cap: 100, mins: 2 * 1440 }),
  { id: 'seat0', label: 'Claude Max', retired: true, five_h: {}, seven_d: {} },
  { id: 'codex', label: 'Codex prolite', five_h: {}, seven_d: {}, today_pts: 7, codex_daily: { cap_pct: 13, state: 'ok', off: false } },
];
const ROWS5 = ['$   30.00  s1-chat', '$   11.00  ops-main', '$   10.00  sm20-main', '$    4.00  wk-a', '$    2.00  wk-b'];
const spend = (warn, rows = ROWS5) => ({
  ceiling: { text: 'spend today $607 / $4,000 (15%) · last 1h $87 (trip $350)', pct: 15, warn },
  spend: { text: 'last 1h $87 API-equiv · 773 calls · 16 sessions', rows },
});
const meter = (over = {}) => render(<CostMeter bars compact seats={SEATS} spend={spend(false)} asOf={NOW} now={NOW} credit={null} {...over} />);
const t = (id) => screen.getByTestId(id).textContent;
const state = (id) => screen.getByTestId(id).querySelector('[role="progressbar"]').getAttribute('data-state');

describe('Day money block as bars (COMP-COCKPIT-MONEY-COMPACT-1)', () => {
  afterEach(() => cleanup());

  const ROW_TABLE = [
    ['each seat is a PAIR: two bars, left = its 5h value, right = its weekly value, each with its own reset, none stacked or shared', () => {
      meter();
      const pair = screen.getByTestId('cost-meter-seat-seat1');
      expect(pair.querySelectorAll('[role="progressbar"]').length).toBe(2);
      const [left, right] = [...pair.querySelectorAll('[role="progressbar"]')];
      expect([left.getAttribute('data-height'), right.getAttribute('data-height')]).toEqual(['70', '9']);
      expect(screen.getByTestId('cost-meter-5h-seat1').contains(left)).toBe(true);
      expect(screen.getByTestId('cost-meter-fable-seat1').contains(right)).toBe(true);
      expect([t('cost-meter-5h-seat1'), t('cost-meter-fable-seat1')]).toEqual(['70%↻27m', '9%↻6d']);
      expect(pair.textContent.endsWith('s1\u00a0')).toBe(true); // SPLIT-2: the seat name, then its reserved (empty) label row
      expect(screen.getByTestId('cost-meter').textContent.match(/5h-only/g)).toBeNull();
      expect(pair.getAttribute('title')).toContain('7d 9%, resets in 6d');
      expect(screen.getAllByRole('progressbar', { hidden: true }).filter((b) => b.closest('[data-testid^="cost-meter-seat-"]')).length).toBe(8);
    }],
    ['bar heights are used % on one 0-100 scale: a Fable bar at 70% of a 70 cap is 70 tall, not full', () => {
      meter();
      const h = (id) => screen.getByTestId(id).querySelector('[role="progressbar"]').getAttribute('data-height');
      expect([h('cost-meter-5h-seat2'), h('cost-meter-5h-seat4'), h('cost-meter-fable-seat3'), h('cost-meter-fable-seat4')]).toEqual(['100', '17', '70', '53']);
    }],
    ['the 5h bar is red at the cap and plain under it, and never amber', () => {
      meter();
      expect([state('cost-meter-5h-seat1'), state('cost-meter-5h-seat2')]).toEqual(['ok', 'full']);
    }],
    // COMP-UI-DROP-FIRST-1 (audit #44): the weekly bar is the overall 7d meter. It has no pace line (the reader prints none
    // for it), so no tick and no amber; it is red at 100 and plain under it. A Fable pace or over-cap no longer moves it.
    ['weekly bar (overall 7d): plain under 100, red at 100, no tick, Fable pace and over-cap ignored', () => {
      const at100 = SEATS.map((s) => (s.id === 'seat4' ? { ...s, seven_d: { ...s.seven_d, used_pct: 100 }, fable: { ...s.fable, pace_pct: 40 } } : s));
      meter({ seats: at100 });
      expect([state('cost-meter-fable-seat2'), state('cost-meter-fable-seat3'), state('cost-meter-fable-seat4')]).toEqual(['ok', 'ok', 'full']);
      expect(screen.queryByTestId('cost-meter-fable-seat3-tick')).toBeNull();
      expect(screen.queryByTestId('cost-meter-fable-seat4-tick')).toBeNull();
      expect(screen.getByTestId('cost-meter-fable-seat4').getAttribute('title')).toContain('weekly (7d, overall) 100%');
    }],
    ['reset labels sit under each bar: 5h 27m / weekly 6d on one seat, 1.5h / 41.2h on another', () => {
      meter();
      expect([t('cost-meter-5h-seat1').endsWith('27m'), t('cost-meter-fable-seat1').endsWith('6d'), t('cost-meter-5h-seat2').endsWith('1.5h'), t('cost-meter-fable-seat2').endsWith('41.2h')]).toEqual([true, true, true, true]);
    }],
    ['Codex with no 5h reading draws only its 7d bar (Codex has no 5h window); a missing 7d is an "n/a" empty track; the points stay on the hover', () => {
      meter();
      expect(screen.getByTestId('cost-meter-codex').querySelectorAll('[role="progressbar"]').length).toBe(1);
      expect(screen.queryByTestId('cost-meter-5h-codex')).toBeNull();
      expect(t('cost-meter-7d-codex')).toBe('n/a\u00a0');
      expect(screen.getByTestId('cost-meter-7d-codex').querySelector('[role="progressbar"]').getAttribute('data-state')).toBe('empty');
      expect(screen.getByTestId('cost-meter-codex').getAttribute('title')).toContain('7/13 pts today');
    }],
    ['U2 M10 + M4: a key says which bar is which; an over pair says why in words; a seat error is plain words, the reason its title', () => {
      meter();
      expect(screen.getByTestId('cost-meter-key')).toBeTruthy();
      expect(screen.getByTestId('cost-meter-seat-seat2-over').textContent).toMatch(/^(over pace|at cap)$/);
      expect(screen.queryByTestId('cost-meter-seat-seat4-over')).toBeNull();
      cleanup();
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      meter({ seats: null, seatsError: "Traceback: KeyError 'five_h'" });
      const err = screen.getByTestId('cost-meter-seats-down');
      expect(err.textContent).toBe('Seat usage: not read, retrying');
      expect(err.getAttribute('title')).toBeNull(); // the raw text is in the browser console
      expect(warn).toHaveBeenCalledWith('[source]', "Traceback: KeyError 'five_h'");
      warn.mockRestore();
    }],
    ['a source that is not there is "not found", with no promise to try again; a failed one is tried again', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      meter({ seats: null, seatsError: 'reader missing: usage_watch.py', spend: { ceiling: { down: 'The spending limit was not found.' }, spend: { down: 'The spending took too long to answer.' } } });
      expect([t('cost-meter-seats-down'), t('cost-meter-dollars-down'), t('cost-meter-hour-down')])
        .toEqual(['Seat usage: not found', 'Spend ceiling: not found', 'Spend in the last hour: not read, retrying']);
      warn.mockRestore();
    }],
    ['Codex with both readings draws them, and a non-ok state turns the 7d bar amber', () => {
      const codex = { id: 'codex', label: 'Codex prolite', five_h: { used_pct: 40, resets_at: at(120) }, seven_d: { used_pct: 80, resets_at: at(3 * 1440) }, today_pts: 7, codex_daily: { cap_pct: 13, state: 'warn', off: false } };
      meter({ seats: [...SEATS.slice(0, 5), codex] });
      expect([t('cost-meter-5h-codex'), t('cost-meter-7d-codex')]).toEqual(['40%↻2.0h', '80%↻3d']);
      expect(screen.getByTestId('cost-meter-7d-codex').querySelector('[role="progressbar"]').getAttribute('data-state')).toBe('warn');
      expect(screen.getByTestId('cost-meter-codex').getAttribute('title')).toContain('(warn)');
    }],
    ['the dollars line keeps its summary and bar together, and a warning turns the bar amber', () => {
      meter({ spend: spend(true) });
      expect(t('cost-meter-ceiling')).toContain('spend today $607 / $4,000 (15%)');
      expect(screen.getByTestId('cost-meter-ceiling-bar').getAttribute('data-state')).toBe('warn');
    }],
    ['sessions collapse to the top 3 inline and "+2 more" expands the rest, then "less" folds it back', () => {
      meter();
      expect(t('cost-meter-sessions')).toBe('s1-chat $30.00 · ops-main $11.00 · sm20-main $10.00');
      fireEvent.click(screen.getByTestId('cost-meter-sessions-more'));
      expect(t('cost-meter-sessions')).toContain('wk-b $2.00');
      expect(t('cost-meter-sessions-more')).toBe('less');
      fireEvent.click(screen.getByTestId('cost-meter-sessions-more'));
      expect(t('cost-meter-sessions')).not.toContain('wk-b');
    }],
    ['three or fewer sessions have no "more" control', () => {
      meter({ spend: spend(false, ROWS5.slice(0, 3)) });
      expect(screen.queryByTestId('cost-meter-sessions-more')).toBeNull();
    }],
    ['the retired seat is a hover on the Seats label, not a visible line', () => {
      meter();
      const label = screen.getByText(/^Seats/);
      expect(label.getAttribute('title')).toBe('1 retired seat hidden: Claude Max');
      expect(screen.getByTestId('cost-meter-retired').className).toContain('sr-only');
    }],
    ['the footer (credit, per-seat note, as-of) is gone: owner 2026-11-01 "remove the last line"', () => {
      meter();
      expect(screen.queryByTestId('cost-meter-foot')).toBeNull();
      expect(screen.queryByTestId('cost-meter-per-seat-usd')).toBeNull();
      expect(screen.queryByTestId('cost-meter-api-credit')).toBeNull();
      expect(screen.queryByTestId('cost-meter-asof')).toBeNull();
    }],
    ['owner D-0043: each seat\'s 5h and 7d bars sit together on one shaded band, Codex on its own', () => {
      meter();
      const bands = [...document.querySelectorAll('[data-band="seat"]')];
      expect(bands.map((b) => b.getAttribute('data-testid'))).toEqual(['cost-meter-seat-seat1', 'cost-meter-seat-seat2', 'cost-meter-seat-seat3', 'cost-meter-seat-seat4', 'cost-meter-codex']);
      for (const b of bands.slice(0, 4)) {
        expect(b.querySelectorAll('[role="progressbar"]').length).toBe(2);
        expect(b.className).toMatch(/\bbg-muted\/40\b/);
        // F4 (U2): a small in-pair gap so two "100%" labels never touch.
        expect(b.firstElementChild.className).toMatch(/\bgap-1\b/);
      }
    }],
  ];
  it.each(ROW_TABLE)('%s', (_name, run) => { run(); });
});

describe('COMP-V2-ACCEPTANCE-FIXES-1 A06 F9: an old seat number says it is old', () => {
  const win = (used, seen, extra = {}) => ({ used_pct: used, resets_at: at(100), status: 'ok', observed_at: at(seen), ...extra });
  const row = (n, five, seven) => ({ id: 'seat' + n, label: 'Claude Team seat ' + n, status: 'ok', five_h: five, seven_d: seven });
  const seats = [
    row(1, win(40, -180), win(20, -180)),
    row(2, win(41, -2), win(21, -2)),
    row(3, win(100, -180, { status: 'stale' }), win(22, -2)),
    row(4, win(43, -2), win(23, -2, { old: true })),
    row(5, win(44, -5, { resets_at: at(-1) }), win(24, -5)),
    { id: 'codex', label: 'Codex', vendor: 'codex', five_h: win(null, -2), seven_d: win(30, -200) },
  ];
  for (const bars of [true, false]) {
    it(bars ? 'bars on Day' : 'list form', () => {
      render(<CostMeter seats={seats} now={NOW} bars={bars} />);
      const text = (n) => screen.getByTestId('cost-meter-seat-seat' + n).textContent;
      expect(text(1)).toMatch(bars ? /40%.*old reading/ : /40%.*old, read 3h ago/);
      expect(text(2)).not.toMatch(/old/);
      expect(text(3)).toMatch(bars ? /at cap · old/ : /100%.*old, read 3h ago/);
      expect(text(4)).toMatch(/old/);
      expect(text(5)).toMatch(/old/);
      if (bars) {
        expect(screen.getByTestId('cost-meter-5h-seat1').title).toContain('old, read 3h ago');
        expect(screen.getByTestId('cost-meter-codex').textContent).toMatch(/old reading/);
      }
    });
  }
});
