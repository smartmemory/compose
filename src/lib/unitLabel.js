/**
 * unitLabel.js — a unit code's plain name from the unit index (COMP-COCKPIT-RULE-PLAIN-1). Pure.
 * `index` is the GET /api/units/index body (`{units: [{id, lane, title, titleSource}], glossary}`), or null while loading.
 */

/** Where a title came from, in the owner's words (titleSource values from lib/unit-index.js). */
export const SOURCE_TEXT = {
  stamp: "from the unit's stamp",
  goal: 'from its goal',
  glossary: 'from the lane glossary',
  brief: 'from its brief',
  unavailable: 'the unit names could not be read (unit index unavailable)',
};

/** COMP-SOURCE-ENVELOPE-1: the explanation for a unit missing from an index its producer reported incomplete. */
export const PARTIAL_TEXT = 'name unavailable: the unit index is incomplete and this unit is not in the part it read';

/** Exact id first (preferring `lane` when several lanes share it), then a lane-qualified `lane/id`. */
function findUnit(units, id, lane) {
  const same = units.filter((u) => u.id === id);
  if (same.length) return same.find((u) => u.lane === lane) ?? same[0];
  const slash = id.indexOf('/');
  if (slash > 0) {
    const l = id.slice(0, slash);
    const bare = id.slice(slash + 1);
    return units.find((u) => u.lane === l && u.id === bare) ?? null;
  }
  return null;
}

/**
 * → `{title, code, source}`; source is a titleSource, 'none' (known hole or unknown unit), 'loading' (no response yet) or
 * 'unavailable' (COMP-COCKPIT-SOURCE-FAULTS-1, RULE-PLAIN M2: the index request finished and failed, `opts.error`; or
 * COMP-SOURCE-ENVELOPE-1: the unit is missing from an index whose producer said it is incomplete, `opts.partial`, so the
 * miss is not a known title hole). A unit the partial index did read keeps its title.
 */
export function unitLabel(id, index, lane, { error = null, partial = null } = {}) {
  const code = String(id ?? '');
  if (!index || !Array.isArray(index.units)) return { title: null, code, source: error ? 'unavailable' : 'loading' };
  const u = findUnit(index.units, code, lane);
  if (!u) return { title: null, code, source: partial?.length ? 'unavailable' : 'none' };
  if (!u.title) return { title: null, code, source: 'none' };
  return { title: u.title, code: u.id, source: u.titleSource ?? 'none' };
}

// The Decisions feed can contain a foreign queue and local records with
// identical IDs. Name only a unique local match. The record panel accepts
// the ID alone, so a second lane anywhere rules out opening that shortcut.
export function questionUnit(id, reading, project, elsewhere) {
  const bare = { code: id, link: false };
  if (elsewhere) return bare;
  if (!project) return { ...unitLabel(id, reading.data), link: true };
  const { data, stale, partial, error } = reading;
  if (reading.project !== project || stale || error || !Array.isArray(data?.units) ||
      !Array.isArray(data.projectLanes)) return bare;
  let matches = data.units.filter(u => u.id === id);
  const slash = id.indexOf('/');
  if (!matches.length && slash > 0) {
    matches = data.units.filter(u => u.lane === id.slice(0, slash) && u.id === id.slice(slash + 1));
  }
  const local = matches.filter(u => data.projectLanes.includes(u.lane));
  if (local.length !== 1) return bare;
  return { code: id, title: local[0].title, link: matches.length === 1 && !partial?.length };
}
