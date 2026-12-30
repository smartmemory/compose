import { ownership } from './roadmap-reader/membership.js';
// One durable intent per workspace. A crash between the record rename and the receipt
// rename is recoverable by resubmitting the same command. Never replay over a third value.
import {
  lstatSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  renameSync,
  unlinkSync,
  realpathSync,
  readdirSync,
} from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { acquireDirLockSync } from './dir-lock.js';
import { replaceFile } from './replace-file.js';

export const hash = (value) =>
  createHash('sha256')
    .update(
      JSON.stringify(value, (_, v) =>
        v && typeof v === 'object' && !Array.isArray(v)
          ? Object.fromEntries(
              Object.keys(v)
                .sort()
                .map((k) => [k, v[k]]),
            )
          : v,
      ),
    )
    .digest('hex');

function stat(path) {
  const entry = lstatSync(path, { throwIfNoEntry: false });
  if (entry && (entry.isSymbolicLink() || realpathSync(path) !== path)) throw Error('Unsafe roadmap location');
  return entry;
}
export function bytes(file) {
  const entry = stat(file);
  if (!entry) return null;
  if (!entry.isFile() || entry.size > 2 * 1024 * 1024) throw Error('Invalid roadmap file');
  return readFileSync(file, 'utf8');
}
const replace = (file, text, mode = 0o600) => replaceFile(file, text, { mode, flush: true });
const folder = (root) => join(root, '.compose', 'roadmap-changes');

export function journal(root) {
  const dir = folder(root),
    events = [];
  if (!stat(dir)) return { events };
  const files = readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .sort();
  let pending;
  for (const name of files) {
    const event = JSON.parse(bytes(join(dir, name)));
    const { checksum, ...body } = event;
    if (
      checksum !== hash(body) ||
      body.previous !== (events.at(-1)?.checksum ?? null) ||
      body.sequence !== events.length + 1
    )
      throw Error('Corrupt roadmap history');
    if (name === 'pending.json') pending = event;
    else if (name === filename(event.sequence)) events.push(event);
    else throw Error('Unexpected receipt');
  }
  return { events, pending };
}
const filename = (n) => String(n).padStart(10, '0') + '.json';
export function locked(root, fn) {
  const dir = folder(root);
  if (!stat(join(root, '.compose'))?.isDirectory()) throw Error('Missing portfolio');
  if (!stat(dir)) mkdirSync(dir, { mode: 0o700, recursive: true });
  const release = acquireDirLockSync(join(dir, 'writer.lock'));
  try {
    const exclude = join(dir, '.gitignore');
    if (!stat(exclude)) writeFileSync(exclude, '*\n', { mode: 0o600, flag: 'wx' });
    return fn(journal(root));
  } finally {
    release();
  }
}
export function persist(root, file, log, body, verify) {
  const dir = folder(root),
    intent = join(dir, 'pending.json');
  const event = log.pending ?? { ...body, checksum: hash(body) };
  const changes = event.changes ?? [event];
  const files = changes.map((change) => (event.changes ? join(root, change.path) : file));
  const serialized = JSON.stringify(event);
  if (Buffer.byteLength(serialized) > 2 * 1024 * 1024) throw Error('Roadmap receipt exceeds the journal read limit');
  for (const [i, change] of changes.entries()) {
    const current = bytes(files[i]);
    if (current !== change.before && !(log.pending && current === change.after))
      throw Error('Record changed during write');
  }
  if (!log.pending) replace(intent, serialized);
  for (const [i, { before, after }] of changes.entries()) {
    const target = files[i];
    const current = bytes(target);
    if (log.pending && current === after) continue;
    if (current !== before) throw Error('Record changed during write');
    if (after === null) unlinkSync(target);
    else {
      if (!stat(dirname(target))) mkdirSync(dirname(target));
      replace(target, after, stat(target)?.mode & 0o777 || 0o600);
    }
  }
  if (changes.some((c, i) => bytes(files[i]) !== c.after)) throw Error('Record readback failed');
  verify();
  renameSync(intent, join(dir, filename(event.sequence)));
  return event;
}

function summary(text, project) {
  if (text === null) return null;
  const { description, status, priority, links, level, parent, phase, build_requirements, planningFactors } = JSON.parse(text);
  return {
    title: description,
    ...(planningFactors && { planningFactors }),
    class: JSON.parse(text).class,
    status,
    priority,
    phase: phase == null ? null : String(phase),
    commitment: JSON.parse(text).commitment ?? 'backlog',
    level,
    // The full id, as the plans in Git name it: a removed item keeps its group.
    ...(parent && { parent: project + ':' + parent }),
    build: build_requirements?.map((r) => JSON.stringify(r)),
    depends_on: links
      .filter((l) => l.kind === 'depends_on')
      .map((l) => (l.to_project ?? project) + ':' + l.to_code + (l.strength === 'soft' ? ' (advisory)' : '')),
  };
}
export function scopedHistory(log, workspace) {
  if (log.pending) throw Error('Pending roadmap change');
  const events = log.events
    .flatMap((event) =>
      event.changes ? event.changes.map((change) => ({ ...event, ...change, batch: event.request })) : [event],
    )
    .map(({ ts, actor, reason, project, code, workspace: scope, operation, before, after, sequence, batch, undo, source }) => {
      if (scope !== workspace) throw Error('History scope changed');
      return {
        ts,
        actor,
        reason,
        id: project + ':' + code,
        operation,
        sequence,
        ...(batch ? { batch, undo } : {}),
        ...(operation === 'complete' && source?.kind === 'landed-commits' && {landings:source.commits}),
        before: summary(before, project),
        after: summary(after, project),
      };
    });
  return { events, invalid: 0, hasLog: events.length > 0 };
}

export const PENDING_FILING = 'Pending proposal requires the exact approved request. Use Recover on the roadmap or run compose roadmap durability recover.';

// Never replay client input from disk. Validate the physical destination using
// the current catalog, then settle only an exact before or after image.
export function settleEnrollment(root, log, catalog, approval) {
  const event = log.pending;
  // A preview, a general repair or an unrelated edit must never settle a
  // proposal for another project. Explicit recovery independently verifies
  // current access and pins this exact event before entering the same check.
  if (event?.operation === 'file-proposal' && (!approval?.fingerprint || !approval.digest ||
      approval.fingerprint !== event.fingerprint || approval.digest !== event.digest))
    throw Error(PENDING_FILING);
  const enrollment = catalog?.config.enrollment;
  if (event) {
    // Recovery can roll back a partial batch before a new command is checked.
    // Validate every affected record, including implicit edits, before any
    // replacement or receipt promotion. Earlier standalone intents have no digest.
    const scope = ownership(root);
    const rows = Array.isArray(event.changes) ? event.changes : [event];
    for (const row of rows) scope.assert(event.project + ':' + row.code);
    if ((scope.member ? hash(scope.member) : undefined) !== event.membershipDigest)
      throw Error('Roadmap membership changed. Restore the approved membership before recovery.');
  }
  if (event?.changes) return settleBatch(root, log, catalog);
  if (!event || !enrollment) return log;
  const { code, project, workspace, path, before, after, sequence } = event;
  const owner = catalog.portfolio.projects.find((p) => p.id === project);
  const product = catalog.portfolio.products.find((p) => p.id === owner?.product);
  if (
    workspace !== enrollment.workspace ||
    project !== enrollment.project ||
    !owner ||
    !product ||
    !/^[A-Z][A-Z0-9-]{0,158}[A-Z0-9]$/.test(code) ||
    join(product.root, owner.records, code, 'feature.json') !== path ||
    before === after ||
    [before, after].some((value) => value !== null && (typeof value !== 'string' || JSON.parse(value)?.code !== code))
  )
    throw Error('Invalid pending roadmap destination');
  const current = bytes(join(root, path));
  const pending = join(folder(root), 'pending.json');
  if (current === after) {
    renameSync(pending, join(folder(root), filename(sequence)));
    return { events: [...log.events, event] };
  }
  if (current !== before) throw Error('Pending roadmap conflict: record differs from both approved images');
  unlinkSync(pending);
  return { events: log.events };
}

// An interrupted batch has one intent. Publish it only when every replacement
// landed. Otherwise restore the prior snapshot, refusing any third value.
function settleBatch(root, log, catalog) {
  const { changes, project, workspace, sequence, operation } = log.pending;
  const owner = catalog?.plans.find((plan) => plan.project === project);
  if (
    !owner ||
    owner.workspace !== workspace ||
    !['bulk-edit', 'bulk-undo', 'file-proposal'].includes(operation) ||
    !Array.isArray(changes) ||
    !changes.length ||
    new Set(changes.map((c) => c.code)).size !== changes.length
  )
    throw Error('Invalid pending batch');
  const files = changes.map(({ code, path, before, after }) => {
    const adding = operation === 'file-proposal' && before === null;
    const file = adding ? newRecordFile(root, catalog, project, code, after) : catalog.locations.get(project + ':' + code)?.file;
    if (
      !file ||
      relative(root, file) !== path ||
      before === after ||
      (adding ? [after] : [before, after]).some((v) => typeof v !== 'string' || JSON.parse(v)?.code !== code)
    )
      throw Error('Invalid pending roadmap destination');
    const current = bytes(file);
    if (current !== before && current !== after) throw Error('Pending roadmap conflict');
    return { file, before, after, current };
  });
  const pending = join(folder(root), 'pending.json');
  if (files.every((f) => f.current === f.after)) {
    renameSync(pending, join(folder(root), filename(sequence)));
    return { events: [...log.events, log.pending] };
  }
  for (const { file, before, current } of files) {
    if (bytes(file) !== current) throw Error('Pending roadmap conflict');
    if (current === before) continue;
    if (before === null) unlinkSync(file);
    else replace(file, before, stat(file).mode & 0o777 || 0o600);
  }
  if (files.some((f) => bytes(f.file) !== f.before)) throw Error('Rollback readback failed');
  unlinkSync(pending);
  return { events: log.events };
}

// A file created in a proposal batch may not exist yet. Reconstruct its
// only permitted location from the checked portfolio, never the intent path.
function newRecordFile(root, catalog, project, code, after) {
  const owner = catalog.portfolio.projects.find(row => row.id === project);
  const product = catalog.portfolio.products.find(row => row.id === owner?.product);
  const row = typeof after === 'string' && JSON.parse(after);
  if (!owner || !product || !/^[A-Z][A-Z0-9-]{0,158}[A-Z0-9]$/.test(code)
    || row?.status !== 'PLANNED' || row?.commitment !== 'backlog' || row?.level !== 'feature')
    throw Error('Invalid pending roadmap destination');
  return join(root, product.root, owner.records, code, 'feature.json');
}
