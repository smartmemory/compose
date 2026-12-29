import { qualified } from './roadmap-execution.js';

// Unqualified readers cannot safely bind a different project's code or promote advisory links.
export function localPrerequisite(link) {
  return (
    link?.kind === 'depends_on' &&
    link.to_project === undefined &&
    (link.strength === undefined || link.strength === 'hard')
  );
}

// A qualified prerequisite belongs to this project only if the full project name matches.
export const localCode = (project, name) => name.startsWith(project + ':') ? name.slice(project.length + 1) : name;

// A project-aware reader can retain qualified endpoints. Advisory links never block a launch.
export function recordPrerequisites(project, code, record) {
  const empty = { needs: [], explicit: false };
  const explicit = record?.links !== undefined || record?.depends_on !== undefined;
  const { depends_on: needs = [], links = [] } = record ?? {};
  const invalid = field => ({ ...empty, fault: 'Invalid ' + field + ' in ' + code + '/feature.json. Check its prerequisites.' });
  const valid = value => typeof value === 'string' && value.trim() && !/[\\/]/.test(value) && !value.startsWith('.');
  if (!Array.isArray(needs) || !needs.every(valid)) return invalid('depends_on');
  if (!Array.isArray(links)) return invalid('links (expected a list of relationships)');
  const local = name => localCode(project, name);
  let typed = false;
  const hard = new Set(needs.map(local));
  for (const link of links) {
    if (!link || typeof link.kind !== 'string') return invalid('link');
    if (link.kind !== 'depends_on') continue;
    if (!valid(link.to_code) || (link.strength !== undefined && !['hard', 'soft'].includes(link.strength)) ||
        (link.to_project !== undefined && !valid(link.to_project))) return invalid('prerequisite link');
    if (link.strength === 'soft') continue;
    typed = true;
    hard.add(link.to_project === undefined || link.to_project === project ? local(link.to_code) : qualified(link.to_project, link.to_code));
  }
  return { explicit, typed, needs: [...hard] };
}

// The reader shows disputed declarations separately from approved edges. Starts
// check both explicit sources, never additional edges from an exported HTML graph.
export function declaredPrerequisites(row) {
  const source = row.dependencySource === 'graph' ? [] : row.depends_on ?? [];
  return [...new Set([...(row.alternative ?? []), ...source])];
}

/** Every item that waits for `id`, directly or through others. One of them as a prerequisite of `id` would be a circle. */
export function needing(rows, id, needs = (row) => row.depends_on ?? []) {
  const found = new Set();
  let next = id ? [id] : [];
  while (next.length) {
    const level = new Set(next);
    next = rows.filter((row) => !found.has(row.id) && needs(row).some((need) => level.has(need))).map((row) => row.id);
    for (const row of next) found.add(row);
  }
  return found;
}
