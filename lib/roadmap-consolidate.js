// Consolidation retains both source records and the exact pre-edit bytes in the batch journal.
// Only the selected survivor inherits dependencies. Never silently edit a different project.
function unique(values) {
  return [...new Map(values.map((v) => [JSON.stringify(v), v])).values()];
}

function combine(links, project) {
  const result = new Map();
  for (const link of links) {
    const key =
      link.kind === 'external'
        ? JSON.stringify(link)
        : JSON.stringify([link.kind, link.to_project ?? project, link.to_code]);
    const old = result.get(key);
    if (!old || (link.kind === 'depends_on' && old.strength === 'soft' && link.strength !== 'soft'))
      result.set(key, link);
  }
  return [...result.values()];
}

export function consolidate(catalog, project, rows, codes, keep) {
  const selected = new Set(codes);
  const dropped = codes.filter((code) => code !== keep);
  const survivor = rows.get(keep);
  if (!selected.has(keep) || !dropped.length || !survivor)
    throw Error('Choose a retained item and at least one duplicate');
  const inputs = codes.map((code) => rows.get(code));
  if (inputs.some((r) => !r || r.status !== 'PLANNED' || r.commitment === 'active' || r.level !== survivor.level))
    throw Error('Merge only unstarted backlog items at the same level');
  const retired = new Set(dropped);
  if (catalog.config.execution?.assignments?.some((a) => a.project === project && retired.has(a.code)))
    throw Error('Move existing execution assignments before merging');
  const targets = (link, owner) =>
    link.kind !== 'external' && (link.to_project ?? owner) === project && retired.has(link.to_code);
  for (const plan of catalog.plans)
    if (plan.project !== project && plan.items.some((r) => r.links.some((l) => targets(l, plan.project))))
      throw Error('Review incoming links from ' + plan.project + ' before merging across projects');
  const changes = new Map();
  const merged = { ...survivor };
  for (const field of ['repositories', 'build_requirements']) {
    const values = unique(inputs.flatMap((r) => r[field] ?? []));
    if (values.length) merged[field] = values;
  }
  const inherited = [survivor, ...dropped.map((id) => rows.get(id))]
    .flatMap((r) => r.links)
    .filter((l) => l.kind === 'external' || (l.to_project ?? project) !== project || !selected.has(l.to_code));
  merged.links = combine([...inherited, ...dropped.map((to_code) => ({ kind: 'supersedes', to_code }))], project);
  changes.set(keep, merged);
  for (const [id, r] of rows) {
    if (retired.has(id)) {
      changes.set(id, { ...r, status: 'SUPERSEDED', supersededBy: keep });
      continue;
    }
    if (id === keep) continue;
    const redirect = (link) => ['depends_on', 'related', 'follow_up'].includes(link.kind) && targets(link, project);
    if (!retired.has(r.parent) && !r.links.some(redirect)) continue;
    if (r.status !== 'PLANNED' || r.commitment === 'active')
      throw Error('Review existing execution or history for ' + id + ' before redirecting it');
    changes.set(id, {
      ...r,
      ...(retired.has(r.parent) ? { parent: keep } : {}),
      links: combine(
        r.links.map((l) => (redirect(l) ? { ...l, to_code: keep } : l)),
        project,
      ),
    });
  }
  return changes;
}
