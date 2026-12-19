import { join } from 'node:path';

// Compare the actual feature files in a retained reading with the same
// snapshots that produced the combined rows. A code alone is never an owner.
export function initiativeMatches({ body, evidence, revision }) {
  const reading = JSON.parse(body);
  const files = new Map();
  for (const proof of Object.values(evidence)) if (proof?.file) files.set(proof.file, []);
  function include({ data, dir, locations }) {
    for (const row of [...data.features, ...data.references]) {
      const file = locations ? locations.get(row.id)?.file : join(dir, row.id, 'feature.json');
      files.get(file)?.push({workspace:data.workspace, id:row.id, digest:row.files?.['feature.json']});
    }
  }
  function resolve(code, entry, visible) {
    const proof = evidence[code];
    if (proof?.ambiguous) return { reason: 'ambiguous' };
    const found = files.get(proof?.file);
    if (!found?.length) return { reason: 'missing' };
    if (found.length > 1) return { reason: 'ambiguous' };
    const [{ workspace, id, digest }] = found;
    const row = visible.get(workspace)?.get(id);
    if (!row) return { reason: 'unassigned' };
    if (!digest || digest !== proof.digest || row.status !== entry.status) return { reason: 'changed' };
    if (row.uncertain) return { reason: 'disputed' };
    return { match: {workspace, id} };
  }
  function finish(workspaces) {
    const visible = new Map(workspaces.filter(w => !w.unavailable).map(w =>
      [w.id, new Map([...w.rows, ...w.references].map(r => [r.id,r]))]));
    const entries = Object.fromEntries(Object.entries(reading.entries).map(([code, entry]) => [code, {
      code, title: entry.title, source: entry.record?.source, kind: entry.kind, status: entry.status,
      rooted: evidence[code]?.rooted, effective: entry.effective, waits: entry.waits, later: entry.later,
      block: entry.start?.reasons.find(r => r.kind !== 'file' || entry.start.answer === 'blocked')?.text,
      caution: entry.start?.reasons.find(r => r.kind === 'file')?.text,
      ...resolve(code, entry, visible),
    }]));
    const trees = reading.trees.map(({key,name,members,targets,defaultTarget}) => ({
      key,name,members,defaultTarget,targets:targets.map(({key,name,scope}) => ({key,name,scope})),
    }));
    return { entries, trees, revision, observedAt: reading.observedAt, complete: reading.complete };
  }
  return { include, finish };
}
