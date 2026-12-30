// Keep the places a selected item occupied at confirmation. A later generated
// table is allowed, but it cannot stand in for a row or section someone removed.
import { activeSweep } from './build-start-claim.js';
import { headingFeature } from './roadmap-heading.js';
import { parseRoadmap } from './roadmap-parser.js';
import { readNarrativeRoadmap } from './roadmap-narrative-read.js';
import { bridgesFeatureRows } from './roadmap-tables.js';

const stops = new Set(['PARKED', 'BLOCKED', 'KILLED', 'SUPERSEDED']);

// A row, a filed section and a phase heading can all name the same item.
// Use the renderer's heading rules, never text from a fenced example.
export function readBuildPlaces(text) {
  const places = new Map();
  const note = (which, { code, status }) => {
    if (!code || code.startsWith('_anon_')) return;
    const item = places.get(code) ?? {};
    item[which] = true;
    if (stops.has(status)) item.hold = status;
    places.set(code, item);
  };
  const table = parseRoadmap(text, {
    continuesTable: bridgesFeatureRows,
    onHeading: (title, status) => note('heading', { code: headingFeature(title), status }),
  });
  for (const row of table) note('table', row);
  for (const section of readNarrativeRoadmap(text).sections) note('section', section);
  return { table, places };
}

// Include the prerequisites and the held or missing items in the request.
// A prerequisite already off the list at review remains a record-only proof.
export function selectedPlaces({ places, sweep }, rows, wanted, confirmed) {
  if (!places) return;
  const selected = new Map();
  const add = code => {
    const place = places.get(code);
    if (place) selected.set(code, place);
  };
  for (const [code, row] of rows) {
    if (!wanted(code)) continue;
    add(code);
    for (const need of row.needs) add(need);
  }
  // A finished record can acquire its first row mid-run. Leave the location
  // empty until a successful writer reports that row to the claim.
  for (const code of sweep.offList) {
    if (!selected.has(code)) selected.set(code, {});
  }
  for (const code of confirmed?.keys() ?? []) {
    if (!rows.has(code)) selected.set(code, { absent: true });
  }
  return [...selected];
}

// The renderer and the start check see the same hold across processes.
export function manualHolds(places, selected) {
  const held = new Map();
  for (const [code, before] of selected) {
    const now = places.get(code);
    if (now?.hold) held.set(code, now.hold.toLowerCase());
    else if (before.absent && !now) held.set(code, 'no longer on the roadmap');
    else if (before.table && !now?.table) held.set(code, 'row removed from the roadmap');
    else if (before.section && !now?.section) held.set(code, 'section removed from the roadmap');
    else if (before.heading && !now?.heading) held.set(code, 'heading removed from the roadmap');
  }
  return held;
}

// Both completion and explicit-path filing can regenerate an entire table.
// Only a successful write can add newly generated rows to a running claim.
export function protectSweep(cwd, base) {
  const sweep = activeSweep(cwd);
  if (!sweep) return null;
  const held = manualHolds(readBuildPlaces(base).places, sweep.selection);
  return { held, remember: content => sweep.remember(parseRoadmap(content)) };
}
