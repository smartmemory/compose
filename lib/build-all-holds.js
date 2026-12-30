// Keep the places a selected item occupied at confirmation. A later generated
// table is allowed, but it cannot stand in for a row or section someone removed.
import { activeSweep } from './build-start-claim.js';
import { headingFeature } from './roadmap-heading.js';
import { parseRoadmap } from './roadmap-parser.js';
import { readNarrativeRoadmap } from './roadmap-narrative-read.js';
import { bridgesFeatureRows } from './roadmap-tables.js';

const stops = new Set(['PARKED', 'BLOCKED', 'KILLED', 'SUPERSEDED']);
export const changesHold = change => change && (stops.has(change.from) || stops.has(change.to));

// A row, a filed section and a phase heading can all name the same item.
// Use the renderer's heading rules, never text from a fenced example.
export function readBuildPlaces(text) {
  const places = new Map();
  const note = (which, { code, status }) => {
    if (!code || code.startsWith('_anon_')) return;
    const item = places.get(code) ?? {};
    item[which] = true;
    if (stops.has(status)) (item.marks ??= []).push({ where: which, status });
    places.set(code, item);
  };
  const table = parseRoadmap(text, {
    continuesTable: bridgesFeatureRows,
    onHeading: (title, status) => note('heading', { code: headingFeature(title), status }),
  });
  for (const row of table) note('table', row);
  for (const section of readNarrativeRoadmap(text, { trailingStatusOnly: true }).sections) note('section', section);
  return { table, places };
}

// A stale detail on a finished prerequisite is different from a new edit
// during the run. Only ignore the exact old word seen at confirmation.
export function buildMark(place, finished, previous) {
  if (!place?.marks) return;
  if (finished && place.table) {
    const old = place.marks.find(m => m.where === 'section');
    if (old && (!previous || previous.oldSection === old.status)) place.oldSection = old.status;
  }
  return visibleMark(place);
}

function visibleMark(place, transition) {
  return place?.marks?.find(({ where, status }) =>
    !(where === 'section' && place.oldSection === status) && status !== transition?.from);
}

// A location helps only when another part of the roadmap disagrees.
export function markReason(place, fallback, transition) {
  const mark = visibleMark(place, transition);
  if (!mark) return;
  const word = fallback ?? mark.status.toLowerCase();
  const differs = ['table', 'section', 'heading'].some(where => where !== mark.where && place[where] &&
    !place.marks.some(other => other.where === where && other.status === mark.status));
  return differs ? word + ' in its ' + mark.where : word;
}

// The page sends only runnable codes. A writer replaces the entire file, so
// the claim must remember existing stops outside that selection as well.
// A prerequisite already off the list at review remains a record-only proof.
export function selectedPlaces({ places, sweep }, rows, wanted, confirmed) {
  if (!places) return;
  const selected = new Map();
  const add = code => {
    const place = places.get(code);
    if (place) selected.set(code, place);
  };
  for (const [code, row] of rows) {
    if (!wanted(code)) {
      if (visibleMark(places.get(code))) add(code);
      continue;
    }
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
export function manualHolds(places, selected, transition) {
  const held = new Map();
  // Even an unselected row may have been put on hold since confirmation.
  for (const [code, place] of places) {
    const why = markReason(place, undefined, transition?.code === code ? transition : undefined);
    if (why) held.set(code, why);
  }
  for (const [code, before] of selected) {
    if (held.has(code)) continue;
    const now = places.get(code);
    if (before.absent && !now) held.set(code, 'no longer on the roadmap');
    else if (before.table && !now?.table) held.set(code, 'row removed from the roadmap');
    else if (before.section && !now?.section) held.set(code, 'section removed from the roadmap');
    else if (before.heading && !now?.heading) held.set(code, 'heading removed from the roadmap');
  }
  return held;
}

// Both completion and explicit-path filing can regenerate an entire table.
// Only a successful write can add newly generated rows to a running claim.
export function protectSweep(cwd, base, transition) {
  const sweep = activeSweep(cwd);
  if (!sweep) return null;
  const held = manualHolds(readBuildPlaces(base).places, sweep.selection, transition);
  return { held, remember: content => sweep.remember(parseRoadmap(content)) };
}
