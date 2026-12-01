/**
 * lookParts.js — pure layout helpers for the three looks of the Live work view (COMP-PLAN-LOOK-1).
 * Inputs are items from `lookData.js`; nothing here touches the DOM.
 */
import { dayStart, hhmm, stuckAge } from '../lookData.js';

const HOUR = 3_600_000;

/** Landed items in four 6-hour bands of the local day (sketch: "LANDED by time of day"). */
export function landBands(items, offsetMin) {
  const bands = [['00-06h', []], ['06-12h', []], ['12-18h', []], ['18-24h', []]];
  for (const i of items) {
    const h = i.since == null ? 0 : Number(hhmm(i.since, offsetMin).slice(0, 2));
    bands[Math.min(3, Math.floor(h / 6))][1].push(i);
  }
  return bands;
}

/** Up = landed or moving with a time; down = stuck-free waits (queued, filed, unknown). */
const UP = new Set(['landed', 'author', 'review', 'fix', 'gate', 'worked']);
export const isUp = (i) => UP.has(i.state);

/**
 * Hour bins for the skyline: `{hours, up: [[item]], down: [[item]], noTime: [item]}`. An item is on the axis when it has a
 * time inside the window; stuck items live in the stuck strip and are left out here.
 */
export function skyBins(items, { startDate, hours, offsetMin }) {
  const d0 = dayStart(startDate, offsetMin);
  const up = Array.from({ length: hours }, () => []);
  const down = Array.from({ length: hours }, () => []);
  const noTime = [];
  for (const i of items) {
    if (i.zone === 'stuck') continue;
    const k = i.since == null ? -1 : Math.floor((i.since - d0) / HOUR);
    if (k < 0 || k >= hours) { noTime.push(i); continue; }
    (isUp(i) ? up : down)[k].push(i);
  }
  for (const col of up) col.sort((a, b) => a.state.localeCompare(b.state));
  return { hours, up, down, noTime };
}

/** Stuck items, longest stuck first; unknown age last. */
export function stuckSorted(items, data) {
  return items.filter((i) => i.zone === 'stuck')
    .map((i) => ({ item: i, age: stuckAge(i, data) }))
    .sort((a, b) => (b.age ?? -1) - (a.age ?? -1));
}

/** Groups for board cards: by lane on one day, by day for the week. Insertion order kept. */
export function groupItems(items, keyOf) {
  const map = new Map();
  for (const i of items) {
    const k = keyOf(i);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(i);
  }
  return [...map.entries()];
}

/** Square size so `n` squares fit about `area` px^2, clamped 6-16 px. */
export function squareSize(n, area) {
  const s = Math.floor(Math.sqrt(area / Math.max(n, 1))) - 2;
  return Math.max(6, Math.min(16, s));
}
