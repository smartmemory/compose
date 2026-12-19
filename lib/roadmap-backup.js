// A private companion to a Git checkout. Copy only durable sources. Host grants,
// delivery queues, locks, live activity and caches never become active on restore.
import { createHash, randomUUID } from 'node:crypto';
import {
  linkSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  writeFileSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { hash } from './roadmap-journal.js';
import { workJournal } from './work-journal.js';

const checksum = (bytes) => createHash('sha256').update(bytes).digest('hex');
const local = [
  'feature-events.jsonl',
  'work-control/events.jsonl',
  'records.json',
  'vision-state.json',
  'graph-layout.json',
];
const day = /^\d{4}-\d{2}-\d{2}\.jsonl$/;
const folder = 'data/ledger-records/';
const baseFiles = (digest) => [
  ...local.map((name) => 'data/' + name),
  ...['evidence', 'replay'].map((name) => 'roadmaps/' + digest + '/' + name + '.json'),
];

function safeFile(root, name) {
  const file = join(root, name);
  if (!lstatSync(file).isFile() || realpathSync(file) !== file) throw Error('Unsafe backup file: ' + name);
  const raw = readFileSync(file);
  if (name.endsWith('.jsonl')) {
    for (const row of raw.toString().split('\n')) if (row.trim()) JSON.parse(row);
  } else JSON.parse(raw);
  return raw;
}

function directory(root, name) {
  let path = root;
  for (const part of dirname(name).split('/')) {
    path = join(path, part);
    if (!existsSync(path)) mkdirSync(path, { mode: 0o700 });
    if (realpathSync(path) !== path) throw Error('Unsafe backup directory');
  }
  return path;
}

function outside(root, path) {
  if (!path) throw Error('Specify a private backup directory outside the workspace');
  const dir = resolve(path);
  if (dir === root || dir.startsWith(root + sep) || realpathSync(dirname(dir)) !== dirname(dir))
    throw Error('Use a physical backup path outside the workspace');
  return dir;
}

function verifyEvidence(name, raw, enrollment) {
  if (name.endsWith('/evidence.json') && hash(JSON.parse(raw)) !== enrollment.evidence)
    throw Error('Backup evidence does not match this enrollment');
}

export function backup(root, enrollment, log, path) {
  const dst = outside(root, path);
  if (existsSync(dst)) throw Error('Use a new backup directory');
  const temp = dst + '.tmp-' + randomUUID();
  const source = join(root, '.compose');
  const files = {};
  const names = baseFiles(enrollment.digest);
  if (existsSync(join(source, folder))) {
    for (const file of readdirSync(join(source, folder))) if (day.test(file)) names.push(folder + file);
  }
  mkdirSync(temp, { mode: 0o700 });
  try {
    for (const name of names) {
      if (!existsSync(join(source, name))) continue;
      const raw = safeFile(source, name);
      verifyEvidence(name, raw, enrollment);
      directory(temp, name);
      writeFileSync(join(temp, name), raw, { mode: 0o600, flag: 'wx', flush: true });
      files[name] = checksum(raw);
      if (checksum(safeFile(temp, name)) !== files[name]) throw Error('Backup readback failed');
    }
    const body = {
      version: 1,
      enrollment: enrollment.digest,
      workspace: enrollment.workspace,
      journal: log.events.at(-1)?.checksum ?? null,
      created: new Date().toISOString(),
      files,
    };
    writeFileSync(join(temp, 'manifest.json'), JSON.stringify({ ...body, checksum: hash(body) }, null, 2) + '\n', {
      mode: 0o600,
      flag: 'wx',
      flush: true,
    });
    renameSync(temp, dst);
    return { backup: dst, files: Object.keys(files).length, checksum: hash(body) };
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

// Verify every byte and all destinations before installing anything. Restarting
// after interruption skips exact matches and refuses any third value.
export function restore(root, enrollment, log, path) {
  const src = outside(root, path);
  if (realpathSync(src) !== src) throw Error('Unsafe backup path');
  const { checksum: expected, ...body } = JSON.parse(safeFile(src, 'manifest.json'));
  if (
    body.version !== 1 ||
    hash(body) !== expected ||
    body.enrollment !== enrollment.digest ||
    body.workspace !== enrollment.workspace ||
    body.journal !== (log.events.at(-1)?.checksum ?? null)
  )
    throw Error('Restore requires the matching enrollment and roadmap journal');
  const dest = join(root, '.compose');
  const pending = [];
  for (const [name, digest] of Object.entries(body.files)) {
    if (
      !baseFiles(enrollment.digest).includes(name) &&
      !(name.startsWith(folder) && day.test(name.slice(folder.length)))
    )
      throw Error('Unexpected backup path');
    const raw = safeFile(src, name);
    if (checksum(raw) !== digest) throw Error('Corrupt backup: ' + name);
    verifyEvidence(name, raw, enrollment);
    if (existsSync(join(dest, name))) {
      if (checksum(safeFile(dest, name)) !== digest) throw Error('Restore would replace existing data: ' + name);
    } else pending.push(name);
  }
  for (const name of pending) directory(dest, name);
  for (const name of pending) {
    const raw = safeFile(src, name);
    if (checksum(raw) !== body.files[name]) throw Error('Backup changed');
    const temp = join(dest, '.restore-' + randomUUID());
    try {
      writeFileSync(temp, raw, { mode: 0o600, flag: 'wx', flush: true });
      linkSync(temp, join(dest, name));
    } finally {
      rmSync(temp, { force: true });
    }
    if (checksum(safeFile(dest, name)) !== body.files[name]) throw Error('Restore readback failed');
  }
  return {
    verified: Object.keys(body.files).length,
    restored: pending.length,
    workEvents: workJournal(root).read().length,
  };
}
