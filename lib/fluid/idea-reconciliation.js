// One source ID may be mentioned by several headings, and one heading can
// promote several IDs. Resolve each ID independently. This module is read-only.
export function indexRoadmap(data) {
  const names = new Map();
  const active = new Set(data.features);
  for (const row of [...data.features, ...(data.references ?? [])]) {
    const add = key => {
      if (!key) return;
      if (!names.has(key)) names.set(key, new Set());
      names.get(key).add(row);
    };
    add(row.id);
    if (row.project && row.id.startsWith(row.project + ':')) add(row.id.slice(row.project.length + 1));
    for (const name of [row.code, row.legacyId, ...(row.aliases ?? [])]) {
      add(name);
      if (row.project && name?.startsWith(row.project + ':')) add(name.slice(row.project.length + 1));
    }
  }
  return (code, idea) => {
    const rows = [...(names.get(code) ?? [])];
    if (!rows.length) return { code, state: 'missing' };
    if (rows.length !== 1 || rows[0].ambiguous) return { code, state: 'ambiguous' };
    const [row] = rows;
    if (!active.has(row)) return { code, state: 'reference' };
    if (row.invalidRecord || row.ownershipHold || row.statusNote) return { code, state: 'disputed' };
    if (row.promotedFrom && row.promotedFrom !== idea) return { code, state: 'source differs' };
    return { code, state: 'found', id: row.id, status: row.status,
      ...(row.promotedFrom === idea && { linked: true }) };
  };
}

export function reconcileIdeas(review, data) {
  const lookup = indexRoadmap(data);
  const groups = new Map();
  for (const row of review.rows) {
    for (const id of new Set(row.ids)) {
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id).push(row);
    }
  }
  const items = [];
  for (const [id, rows] of groups) {
    const entries = rows.filter(r => !r.receipt);
    const receipts = rows.filter(r => r.receipt);
    const codes = new Set(rows.flatMap(r => r.targets ?? []));
    const targets = [...codes].map(code => lookup(code, id));
    const reasons = [];
    if (!entries.length) reasons.push('Missing original');
    if (entries.length > 1) reasons.push('ID reused');
    if (entries.some(e => e.ids.length > 1)) reasons.push('Shared entry');
    if (entries.some(e => !e.status || e.status === 'MULTIPLE')) reasons.push('Check status');
    if (receipts.length && entries.some(e => e.status !== 'PROMOTED')) reasons.push('Status differs');
    if (entries.some(e =>
      (e.section === 'Killed Ideas' && e.status !== 'KILLED') ||
      (e.section === 'Promoted Ideas' && e.status !== 'PROMOTED') ||
      (e.section === 'Ideas' && e.status === 'KILLED'))) reasons.push('Section differs');
    if (rows.some(r => r.unclear || ((r.receipt || r.status === 'PROMOTED') && !r.targets?.length)))
      reasons.push('Target unclear');
    if (codes.size > 1 && (targets.some(t => t.state !== 'found') ||
      new Set(targets.map(t => t.id)).size !== 1)) reasons.push('Targets differ');
    if (targets.some(t => t.state !== 'found')) reasons.push('Check roadmap');
    items.push({ id, entries: entries.map(r => r.line), receipts: receipts.map(r => r.line), targets, reasons });
  }
  return { workspace: data.workspace, roadmap: data.revision, source: review.revision,
    ...(data.membershipRevision && { membership: data.membershipRevision }), items };
}
