// Assemble a disposable, full-size projection. Every claim is accounted for separately from the simulated graph.
import { createHash } from 'node:crypto';
import { roadmapIndex } from './roadmap-model.js';
import { projectRoadmap, exportRelationships } from './roadmap-reader/relationships.js';

const hash = (x) => createHash('sha256').update(JSON.stringify(x)).digest('hex');
const strict = /^[A-Z][A-Z0-9-]*[A-Z0-9]$/;
const pair = (from, to) => JSON.stringify([from, to]);

// Reserve the old spelling first. Never pick a winner between colliding codes.
function identities(rows, choices) {
  const names = new Map(),
    codes = new Map();
  for (const row of rows) {
    const code =
      choices.get(row.id)?.code ??
      (strict.test(row.id)
        ? row.id
        : row.id
            .replace(/(\d)([a-z])$/, '$1-$2')
            .replace(/[._]/g, '-')
            .toUpperCase());
    for (const name of new Set([row.id, code])) {
      const key = name.toUpperCase();
      if (names.has(key) && names.get(key) !== row.id) throw new Error('Ambiguous proposed identity: ' + name);
      names.set(key, row.id);
    }
    codes.set(row.id, code);
  }
  return codes;
}

// Freeze exceptions against the precise source revision. Explicit additions need a supporting citation.
export function rehearse(data, decisions = { sourceRevision: data.revision }) {
  if (data.portfolio || decisions.sourceRevision !== data.revision) throw new Error('Rehearsal source changed');
  const current = projectRoadmap(data);
  const graph = exportRelationships(current);
  const rows = [...current.features, ...current.references];
  const byId = new Map(rows.map((r) => [r.id, r]));
  const choices = new Map((decisions.records ?? []).map((r) => [r.id, r]));
  if (choices.size !== (decisions.records ?? []).length) throw new Error('Duplicate record decision');
  for (const r of choices.values())
    if (!byId.has(r.id) || !r.evidence?.trim()) throw new Error('Invalid record decision');
  const codes = identities(rows, choices);
  const claims = dispositions(graph, byId, decisions);
  const items = rows.map((r) => projectItem(r, codes, choices.get(r.id), claims));
  const plan = { workspace: data.workspace, project: data.project, items };
  const index = roadmapIndex(plan);
  for (const row of rows) {
    const mapped = index.resolve(row.id);
    if (mapped?.code !== codes.get(row.id) || mapped.status !== row.status)
      throw new Error('Record drift: ' + row.id);
  }
  const result = {
    sourceRevision: data.revision,
    plan,
    claims,
    decisions,
    counts: {
      items: items.length,
      aliases: items.filter((i) => i.aliases).length,
      archived: current.references.length,
      workEvidence: current.tasks.length,
      skipped: current.skipped.length,
      extra: current.extra.length,
      mapped: graph.dependencies.length,
      review: graph.review.length,
      unresolved: graph.unresolved.length,
      simulated: items.reduce((n, i) => n + i.links.length, 0),
    },
    evidence: {
      work: current.tasks,
      skipped: current.skipped,
      extra: current.extra,
      groups: current.blocks,
      unmatched: current.graph?.unmatched ?? [],
      sources: rows.map(({ id, files, source, statusNote, ambiguous, parent }) => ({
        id,
        files,
        source,
        statusNote,
        ambiguous,
        parent,
      })),
    },
  };
  return { ...result, digest: hash(result) };
}

function dispositions(graph, byId, decisions) {
  const ledger = new Map();
  for (const edge of [...graph.review, ...graph.unresolved]) {
    const reason = edge.reason ?? 'unresolved';
    const key = pair(edge.from, edge.to);
    if (ledger.has(key)) throw new Error('Duplicate claim: ' + key);
    const row = byId.get(edge.to);
    ledger.set(key, { ...edge, reason, source: row.source, disposition: 'hold', evidence: reason });
  }
  const seen = new Set();
  for (const decision of decisions.links ?? []) {
    const { from, to, evidence, disposition } = decision;
    const key = pair(from, to);
    if (seen.has(key) || !byId.has(to) || !evidence?.trim() || !['hold', 'exclude', 'propose'].includes(disposition))
      throw new Error('Invalid link decision: ' + key);
    const original = ledger.get(key);
    if (!original && disposition !== 'propose') throw new Error('Unknown claim: ' + key);
    if (disposition === 'propose') {
      const target = byId.get(from);
      if (
        !target ||
        target.ambiguous ||
        byId.get(to).ambiguous ||
        target.invalidRecord ||
        byId.get(to).invalidRecord ||
        ['SUPERSEDED', 'KILLED'].includes(target.status) ||
        byId.get(to).depends_on.includes(from)
      )
        throw new Error('Invalid proposed prerequisite: ' + key);
    }
    ledger.set(key, {
      ...(original ?? { from, to, reason: 'additional', source: byId.get(to).source }),
      disposition,
      evidence,
    });
    seen.add(key);
  }
  return [...ledger.values()];
}

function projectItem(row, codes, choice, claims) {
  const code = codes.get(row.id);
  const deps = row.depends_on.filter((id) => codes.has(id));
  for (const claim of claims) if (claim.to === row.id && claim.disposition === 'propose') deps.push(claim.from);
  if (choice?.parent && !codes.has(choice.parent)) throw new Error('Missing proposed parent: ' + row.id);
  return {
    code,
    ...(code !== row.id ? { aliases: [row.id] } : {}),
    level: choice?.level ?? 'feature',
    ...(choice?.parent ? { parent: codes.get(choice.parent) } : {}),
    description: choice?.description ?? row.title,
    status: row.status,
    priority: row.priority ?? null,
    ...(row.planningFactors && { planningFactors: row.planningFactors }),
    links: deps.map((id) => ({ kind: 'depends_on', to_code: codes.get(id) })),
  };
}
