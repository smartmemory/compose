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
  rmSync,
} from 'node:fs';
import { join, dirname } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { acquireDirLockSync } from './dir-lock.js';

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
function replace(file, text, mode = 0o600) {
  const tmp = join(dirname(file), '.compose-' + randomUUID());
  try {
    writeFileSync(tmp, text, { mode, flag: 'wx', flush: true });
    renameSync(tmp, file);
  } finally {
    rmSync(tmp, { force: true });
  }
}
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
  const { before, after } = event;
  const current = bytes(file);
  if (current !== before && !(log.pending && current === after)) throw Error('Record changed during write');
  const serialized = JSON.stringify(event);
  if (Buffer.byteLength(serialized) > 2 * 1024 * 1024) throw Error('Roadmap receipt exceeds the journal read limit');
  if (!log.pending) replace(intent, serialized);
  if (current !== after) {
    if (after === null) unlinkSync(file);
    else {
      if (!stat(dirname(file))) mkdirSync(dirname(file));
      replace(file, after, stat(file)?.mode & 0o777 || 0o600);
    }
  }
  if (bytes(file) !== after) throw Error('Record readback failed');
  verify();
  renameSync(intent, join(dir, filename(event.sequence)));
  return event;
}

function summary(text, project) {
  if (text === null) return null;
  const { description, status, priority, links, level, parent, build_requirements } = JSON.parse(text);
  return {
    title: description,
    status,
    priority,
    commitment: JSON.parse(text).commitment ?? 'backlog',
    level,
    parent,
    build: build_requirements?.map((r) => JSON.stringify(r)),
    depends_on: links
      .filter((l) => l.kind === 'depends_on')
      .map((l) => (l.to_project ?? project) + ':' + l.to_code + (l.strength === 'soft' ? ' (advisory)' : '')),
  };
}
export function scopedHistory(log, workspace) {
  if (log.pending) throw Error('Pending roadmap change');
  const events = log.events.map(
    ({ ts, actor, reason, project, code, workspace: scope, operation, before, after, sequence }) => {
      if (scope !== workspace) throw Error('History scope changed');
      return {
        ts,
        actor,
        reason,
        id: project + ':' + code,
        operation,
        sequence,
        before: summary(before, project),
        after: summary(after, project),
      };
    },
  );
  return { events, invalid: 0, hasLog: events.length > 0 };
}

// Never replay client input from disk. Validate the physical destination using
// the current catalog, then settle only an exact before or after image.
export function settleEnrollment(root, log, catalog) {
  const event = log.pending;
  const enrollment = catalog?.config.enrollment;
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
