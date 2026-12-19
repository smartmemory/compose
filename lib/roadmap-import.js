// Dry run only. A proposed classification never grants permission to write.
import { localPrerequisite } from './roadmap-prerequisite.js';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadSchema } from '../server/schema-validator.js';
import { roadmapIndex, portfolioIndex, qualified } from './roadmap-model.js';
import { migrationAudit } from './roadmap-migration-audit.js';

const { ajv } = loadSchema(fileURLToPath(new URL('../contracts/feature-json.schema.json', import.meta.url)));
const contract = new URL('../docs/features/COMP-ROOM-ROADMAP/import-contract.json', import.meta.url);
const validate = ajv.compile(JSON.parse(readFileSync(contract, 'utf8')));
const digest = (value) =>
  createHash('sha256')
    .update(
      JSON.stringify(value, (_, v) =>
        v && typeof v === 'object' && !Array.isArray(v)
          ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
          : v,
      ),
    )
    .digest('hex');

function reasonsFor(audit, row, existing) {
  const reasons = [];
  if (row.duplicate) reasons.push('duplicate');
  if (audit.conflicts.some((c) => c.id === row.id && (c.record || c.graphExtras))) reasons.push('conflict');
  if (audit.unresolved.some((c) => c.id === row.id)) reasons.push('unresolved');
  if (audit.graphOnly.some((c) => c.id === row.id)) reasons.push('graph-only');
  if (existing.resolve(row.id)) reasons.push('already-present');
  return reasons;
}

// The destination must keep the source name, status and exact prerequisite set.
function checkMapping(index, source, after) {
  if (index.resolve(source.id) !== after || source.status !== after.status)
    throw new Error('Lost identity or status: ' + source.id);
  if (
    after.build_requirements?.length ||
    after.links.some((link) => link.kind === 'depends_on' && !localPrerequisite(link))
  )
    throw new Error('Unverified dependency layer: ' + source.id);
  const deps = new Set(after.links.filter(localPrerequisite).map((l) => l.to_code));
  if (deps.size !== source.depends_on.length || source.depends_on.some((id) => !deps.has(index.resolve(id)?.code)))
    throw new Error('Changed prerequisites: ' + source.id);
}

// Even an empty bootstrap catalog must respect all existing names in the source project.
function checkNames(data, changes) {
  const reserved = new Map();
  for (const id of [...data.features, ...data.references, ...data.skipped].map((r) => r.id).concat(data.extra)) {
    if (!id) continue;
    const key = id.toUpperCase();
    reserved.set(key, reserved.has(key) && reserved.get(key) !== id ? null : id);
  }
  for (const { source, after } of changes) {
    for (const name of [after.code, ...(after.aliases ?? [])]) {
      const key = name.toUpperCase();
      if (reserved.has(key) && (reserved.get(key) !== source.id || name !== source.id))
        throw new Error('Existing source identity: ' + name);
    }
  }
}

// Check all peer plans without allowing one project's aliases to satisfy another project's imports.
function destinationIndex(plan, destination) {
  if (!destination) return roadmapIndex(plan);
  const index = portfolioIndex(plan.workspace, destination.config, [plan, ...destination.peers]);
  return { resolve: (id) => index.resolve(qualified(plan.project, id)) };
}

// Only missing current records qualify. Leave conflicting or unclassified entries visible.
export function previewImport(plan, data, choices = new Map(), destination) {
  if (
    data.portfolio ||
    plan.workspace !== data.workspace ||
    (destination?.sourceProject ?? plan.project) !== data.project
  )
    throw new Error('Wrong import scope');
  const existing = destinationIndex(plan, destination);
  const audit = migrationAudit(data);
  const changes = [],
    held = [];
  for (const row of audit.missing.current) {
    const { id, source } = row;
    const reasons = reasonsFor(audit, row, existing);
    if (!choices.has(id)) {
      if (!row.idCompatible) reasons.push('code');
      held.push({ id, reasons: [...reasons, 'classification'] });
      continue;
    }
    if (reasons.length) throw new Error('Unresolved source ' + id + ': ' + reasons.join(', '));
    changes.push({ source: { id, ...source }, before: null, after: choices.get(id) });
  }
  if (changes.length !== choices.size) throw new Error('Unknown or ineligible source');
  const index = destinationIndex({ ...plan, items: plan.items.concat(changes.map((c) => c.after)) }, destination);
  checkNames(data, changes);
  const originals = new Map(data.features.map((f) => [f.id, f]));
  for (const { source, after } of changes) checkMapping(index, originals.get(source.id), after);
  const preview = {
    version: 1,
    workspace: plan.workspace,
    project: plan.project,
    sourceRevision: data.revision,
    catalogRevision: digest(destination ? { plan, destination } : plan),
    ...(destination ? { sourceProject: data.project } : {}),
    changes,
    held,
  };
  const result = { ...preview, digest: digest(preview) };
  if (!validate(result)) throw new Error('Invalid import preview: ' + JSON.stringify(validate.errors));
  return result;
}

// Rebuild from fresh reads. Reject added fields, omitted exceptions, edits and stale inputs.
export function checkPreview(plan, data, preview, destination) {
  if (!validate(preview)) throw new Error('Invalid import preview');
  const choices = new Map(preview.changes.map((c) => [c.source.id, c.after]));
  const fresh = previewImport(plan, data, choices, destination);
  if (digest(fresh) !== digest(preview)) throw new Error('Import preview changed');
  return true;
}
