/**
 * roadmap-unit-links.js — the one unit -> roadmap record join (COMP-PLAN-LOOK-1 fix r1 rule, shared by COMP-OVERVIEW-1).
 *
 * A unit is named by a feature with its id, a task with its id, or a task listing it in `units[]` (the task's `parent` is
 * its feature). Every record naming an id is kept; when they belong to more than one feature the entry carries
 * `ambiguous: [{id, level, feature, source}]` (never silently the first). `records` maps a record's own id (feature or
 * task) the same way. Pure: the caller passes the records and how to shape one entry.
 */

/**
 * @param {object[]} features feature records ({id, level: 'feature', ...})
 * @param {object[]} tasks task records ({id, level: 'task', parent, units})
 * @param {(rec: object, via: string) => object} entryOf one entry; must carry `feature` (the feature id it belongs to)
 * @returns {{units: Record<string, object>, records: Record<string, object>}}
 */
export function collectRecordLinks(features, tasks, entryOf) {
  const collect = () => {
    const all = new Map();
    return {
      put(key, rec, via) { if (key) { const k = String(key); if (!all.has(k)) all.set(k, []); all.get(k).push(entryOf(rec, via)); } },
      done() {
        const out = {};
        for (const [k, list] of all) {
          const fs = new Set(list.map((e) => e.feature));
          out[k] = fs.size > 1
            ? { ...list[0], ambiguous: list.map(({ id, level, feature, source }) => ({ id, level, feature, source })) }
            : list[0];
        }
        return out;
      },
    };
  };
  const units = collect();
  const records = collect();
  for (const f of features) { units.put(f.id, f, 'feature'); records.put(f.id, f, 'feature'); }
  for (const t of tasks) { units.put(t.id, t, 'task'); records.put(t.id, t, 'task'); }
  for (const t of tasks) for (const u of t.units ?? []) units.put(u, t, 'task units');
  return { units: units.done(), records: records.done() };
}
