// Keep the places a selected item occupied at confirmation. A later generated
// table is allowed, but it cannot stand in for a row or section someone removed.
import { parseRoadmap } from './roadmap-parser.js';
import { readNarrativeRoadmap } from './roadmap-narrative-read.js';

const stops = new Set(['PARKED', 'BLOCKED', 'KILLED', 'SUPERSEDED']);

// A table and a section can name the same feature. Either can stop it.
export function listedPlaces(text, table = parseRoadmap(text)) {
  const places = new Map();
  const note = (which, { code, status }) => {
    const item = places.get(code) ?? {};
    item[which] = true;
    if (stops.has(status)) item.hold = status.toLowerCase();
    places.set(code, item);
  };
  for (const row of table) note('table', row);
  for (const section of readNarrativeRoadmap(text).sections) note('section', section);
  return places;
}

// Only names and presence flags travel with the short-lived claim. No prose,
// approval material or path is copied into a second store.
export function selectedPlaces(places, codes) {
  if (!places) return;
  return Array.from(codes, code => [code, places.get(code)]).filter(([, place]) => place);
}

// The renderer and the start check must see the same hold, even in different
// processes. A removed section remains removed when the record still exists.
export function manualHolds(places, selected) {
  const held = new Map();
  for (const [code, before] of selected) {
    const now = places.get(code);
    if (now?.hold) held.set(code, now.hold);
    else if (before.table && !now?.table) held.set(code, 'row removed from the roadmap');
    else if (before.section && !now?.section) held.set(code, 'section removed from the roadmap');
  }
  return held;
}
