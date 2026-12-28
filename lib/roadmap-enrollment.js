// Offline enrollment is an atomic pointer change. The original roadmap and every
// source document stay in place. No path or approval is taken from an HTTP client.
import { createHash } from 'node:crypto';
import { join, relative } from 'node:path';
import {
  readFileSync,
  realpathSync,
  readdirSync,
  mkdirSync,
  unlinkSync,
  linkSync,
  renameSync,
  existsSync,
} from 'node:fs';
import { capture, captureSource } from './roadmap-reader/snapshot.js';
import { rehearse } from './roadmap-rehearsal.js';
import { hash, locked, bytes } from './roadmap-journal.js';
import { localPrerequisite } from './roadmap-prerequisite.js';
import { replaceFile } from './replace-file.js';
import { portfolioIndex } from './roadmap-model.js';

const manifest = (root) => join(root, '.compose/roadmap-portfolio.json');
const location = (root, digest) => join(root, '.compose/roadmaps', digest);
function directory(path) {
  if (!existsSync(path)) mkdirSync(path, { mode: 0o700 });
  if (realpathSync(path) !== path) throw Error('Unsafe enrollment directory');
}
function checkpoint(path, obj) {
  const text = JSON.stringify(obj, null, 2) + '\n';
  if (existsSync(path)) {
    if (realpathSync(path) !== path || readFileSync(path, 'utf8') !== text)
      throw Error('Enrollment checkpoint changed');
    return;
  }
  replaceFile(path, text, { create: true, mode: 0o600, flush: true });
}

export function prepareEnrollment(root, review) {
  root = realpathSync(root);
  if (bytes(manifest(root))) throw Error('Already enrolled');
  return fromSource(root, review);
}

function fromSource(root, review) {
  const snapshot = captureSource(root);
  const { data, dir } = snapshot;
  const checked = rehearse(data, review.decisions);
  const { plan, claims } = checked;
  if (!snapshot.path || claims.some((c) => c.disposition === 'hold')) throw Error('Unresolved enrollment review');
  const { workspace, project, items } = plan;
  const aliases = Object.fromEntries(items.flatMap((i) => (i.aliases ?? []).map((id) => [id, i.code])));
  const original = (id) => aliases[id] ?? id;
  const index = new Map(items.map((i) => [i.code, i]));
  const extra = [];
  for (const code of data.extra) {
    if (data.references.some((r) => r.id === code)) continue;
    const text = bytes(join(dir, code, 'feature.json'));
    const record = JSON.parse(text);
    if (record.code !== code || index.has(code)) throw Error('Additional record conflict');
    const item = {
      code,
      status: record.status,
      description: record.description?.trim() || code,
      level: 'feature',
      ...(record.priority != null ? { priority: record.priority } : {}),
      links: [
        ...new Set([
          ...(record.depends_on ?? []),
          ...(record.links ?? []).filter(localPrerequisite).map((l) => l.to_code),
        ]),
      ].map((target) => ({ kind: 'depends_on', to_code: original(target) })),
    };
    items.push(item);
    index.set(code, item);
    extra.push({
      id: code,
      parent: '@records',
      source: { file: relative(root, join(dir, code, 'feature.json')) },
      originalHash: hash(text),
    });
  }
  const changes = [];
  for (const [id, decision] of Object.entries(review.statuses ?? {})) {
    const item = index.get(original(id));
    if (!item || item.status !== decision.before || !decision.reason?.trim() || decision.after !== item.status)
      throw Error('Import must preserve lifecycle status');
    changes.push({ id, ...decision });
  }
  const groups = data.blocks;
  const work = new Map(data.tasks.map((t) => [t.id, t]));
  const assignments = [],
    seen = new Set();
  for (const choice of review.work ?? []) {
    const t = work.get(choice.id);
    if (!t || seen.has(t.id) || !choice.decision?.trim()) throw Error('Work review mismatch');
    const { decision, observed, ...candidate } = choice;
    if (hash(candidate) !== hash(t) || !Array.isArray(observed)) throw Error('Work evidence changed');
    seen.add(t.id);
    if (choice.decision !== 'verified') continue;
    if (t.units.length !== 1 || choice.observed?.length !== 1 || choice.observed[0] !== t.parent)
      throw Error('Unconfirmed assignment');
    assignments.push({ project, code: original(t.parent), work: t.units[0] });
  }
  if (seen.size !== work.size) throw Error('Missing work decisions');
  const landed = new Set(review.landed ?? []);
  const evidence = {
    source: relative(root, snapshot.path),
    head: snapshot.head,
    roadmapRevision: data.roadmapRevision,
    archiveCount: data.archiveCount,
    archiveUnavailable: data.archiveUnavailable,
    groups,
    skipped: data.skipped,
    extra: data.extra,
    rows: [...data.features, ...data.references, ...extra].map((r) => ({
      id: r.id,
      code: original(r.id),
      parent: r.parent,
      bug: r.bug,
      landedWork: landed.has(r.id),
      placed_by: r.placed_by,
      source: r.source,
      archived: r.archived,
      originalHash: r.originalHash,
      ambiguous: r.ambiguous,
      invalidRecord: r.invalidRecord,
    })),
    changes,
    claims,
    tasks: review.work,
    history: snapshot.history,
    entries: [...(snapshot.entries ?? [])],
    lines: snapshot.lines,
  };
  // The tracked catalog carries grouping and archive identity only. Original text,
  // events, receipts for work and private paths remain in the local evidence store.
  const { lines, history, entries, tasks, claims: privateClaims, changes: notes, ...catalog } = evidence;
  catalog.excluded = claims.filter((c) => c.disposition === 'exclude').length;
  const digest = hash([checked.digest, plan, review, assignments, catalog]);
  const enrollment = {
    workspace,
    project,
    revision: data.revision,
    digest,
    catalog: hash(catalog),
    evidence: hash(evidence),
  };
  const records = relative(root, join(location(root, digest), 'records'));
  const config = {
    version: 1,
    enrollment,
    products: [
      { id: project, root: '.', projects: [{ id: project, records, resources: [{ kind: 'folder', path: '.' }] }] },
    ],
    execution: { assignments },
  };
  portfolioIndex(workspace, config, [plan]);
  return {
    config,
    plan,
    evidence,
    catalog,
    receipt: {
      ...enrollment,
      recordHash: hash(
        items
          .map((i) => [
            i.code,
            createHash('sha256')
              .update(JSON.stringify(i, null, 2) + '\n')
              .digest('hex'),
          ])
          .sort(),
      ),
      items: items.length,
      assignments: assignments.length,
      dependencies: items.reduce((n, r) => n + r.links.length, 0),
      sourceItems: data.features.length,
      archives: data.references.length,
      additional: extra.length,
    },
  };
}

function verify(root, batch) {
  const { plan, config } = batch;
  const records = join(root, config.products[0].projects[0].records);
  if (readdirSync(records).length !== plan.items.length) throw Error('Destination size changed');
  for (const item of plan.items) {
    if (hash(JSON.parse(bytes(join(records, item.code, 'feature.json')))) !== hash(item))
      throw Error('Destination changed');
  }
}
export function enroll(root, review, approved) {
  root = realpathSync(root);
  return locked(root, (log) => {
    const file = manifest(root);
    const existing = JSON.parse(bytes(file));
    if (existing) {
      if (existing.enrollment?.digest !== approved) throw Error('Different portfolio enrolled');
      capture(root);
      return { digest: approved, already: true };
    }
    if (log.pending || log.events.length) throw Error('Existing roadmap journal');
    const batch = prepareEnrollment(root, review);
    if (approved !== batch.receipt.digest) throw Error('Enrollment preview changed');
    const folder = stage(root, batch);
    if (prepareEnrollment(root, review).receipt.digest !== approved) throw Error('Source changed during import');
    const pending = join(folder, 'activate.json');
    checkpoint(pending, batch.config);
    linkSync(pending, file);
    unlinkSync(pending);
    try {
      const read = capture(root).data;
      if (read.features.length + read.references.length !== batch.plan.items.length)
        throw Error('Read-back mismatch');
    } catch (err) {
      unlinkSync(file);
      throw err;
    }
    return batch.receipt;
  });
}

export function rollbackEnrollment(root, approved) {
  root = realpathSync(root);
  return locked(root, (log) => {
    const config = JSON.parse(bytes(manifest(root)));
    if (
      !/^[a-f0-9]{64}$/.test(approved) ||
      config?.enrollment?.digest !== approved ||
      log.pending ||
      log.events.length
    )
      throw Error('Rollback refused');
    const folder = location(root, approved);
    if (hash(config) !== hash(JSON.parse(bytes(join(folder, 'manifest.json'))))) throw Error('Manifest changed');
    const current = capture(root);
    const rows = [...current.data.features, ...current.data.references];
    if (
      hash(rows.map((r) => [r.code, r.files['feature.json']]).sort()) !==
      JSON.parse(bytes(join(folder, 'receipt.json'))).recordHash
    )
      throw Error('Records changed');
    unlinkSync(manifest(root));
    return { rolledBack: approved };
  });
}

function stage(root, batch) {
  const folder = location(root, batch.receipt.digest);
  directory(join(root, '.compose/roadmaps'));
  directory(folder);
  directory(join(folder, 'records'));
  for (const item of batch.plan.items) {
    const dir = join(folder, 'records', item.code);
    directory(dir);
    checkpoint(join(dir, 'feature.json'), item);
  }
  checkpoint(join(folder, 'catalog.json'), batch.catalog);
  checkpoint(join(folder, 'evidence.json'), batch.evidence);
  checkpoint(
    join(folder, 'aliases.json'),
    Object.fromEntries(batch.evidence.rows.filter((r) => r.id !== r.code).map((r) => [r.id, r.code])),
  );
  checkpoint(join(folder, 'receipt.json'), batch.receipt);
  checkpoint(join(folder, 'manifest.json'), batch.config);
  verify(root, batch);
  return folder;
}

// Only an untouched enrollment can be regenerated. The active version remains
// readable until the final atomic replacement. Never replay over an edit.
function original(root, expected) {
  const config = JSON.parse(bytes(manifest(root)));
  if (!/^[a-f0-9]{64}$/.test(expected) || config?.enrollment?.digest !== expected) throw Error('Enrollment changed');
  const dir = location(root, expected);
  if (hash(config) !== hash(JSON.parse(bytes(join(dir, 'manifest.json'))))) throw Error('Manifest changed');
  const current = capture(root).data;
  const rows = [...current.features, ...current.references];
  if (
    hash(rows.map((r) => [r.code, r.files['feature.json']]).sort()) !==
    JSON.parse(bytes(join(dir, 'receipt.json'))).recordHash
  )
    throw Error('Records changed');
  return rows;
}

export function refreshEnrollment(root, review, previous, approved) {
  root = realpathSync(root);
  return locked(root, (log) => {
    if (log.pending || log.events.length) throw Error('Cannot refresh an edited roadmap');
    const rows = original(root, previous);
    const batch = fromSource(root, review);
    const proposed = new Map(batch.plan.items.map((item) => [item.code, item]));
    for (const row of rows) {
      if (proposed.get(row.code)?.status !== row.status) throw Error('Existing item changed: ' + row.code);
    }
    if (approved === undefined) return batch.receipt;
    if (approved !== batch.receipt.digest || previous === approved) throw Error('Refresh preview changed');
    const folder = stage(root, batch);
    if (fromSource(root, review).receipt.digest !== approved) throw Error('Source changed during import');
    original(root, previous);
    const pending = join(folder, 'activate.json');
    checkpoint(pending, batch.config);
    renameSync(pending, manifest(root));
    try {
      const current = capture(root).data;
      if (current.features.length + current.references.length !== proposed.size) throw Error('Refresh mismatch');
    } catch (err) {
      const restore = join(folder, 'restore.json');
      checkpoint(restore, JSON.parse(bytes(join(location(root, previous), 'manifest.json'))));
      renameSync(restore, manifest(root));
      throw err;
    }
    return batch.receipt;
  });
}
