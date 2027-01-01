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
import { withStartLedger, restoreHold, validateOutcome } from './roadmap-launch-receipts.js';
import { verifyBoundClaim, verifyObservation } from './launch-executor-proof.js';
import { workJournal } from './work-journal.js';
import { pinnedRefs } from './work-execution-evidence.js';

const checksum = (bytes) => createHash('sha256').update(bytes).digest('hex');
const local = [
  'feature-events.jsonl',
  'work-control/events.jsonl',
  'records.json',
  'vision-state.json',
  'graph-layout.json',
];
const workLog = 'data/work-control/events.jsonl';
const proofs = 'data/work-control/evidence/';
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
  if (name.startsWith(proofs)) return raw;
  if (name.endsWith('.jsonl')) {
    for (const row of raw.toString().split('\n')) if (row.trim()) JSON.parse(row);
  } else {
    try {
      JSON.parse(raw);
    } catch (error) {
      if (startFile(name)) throw Error('Corrupt backup: ' + name);
      throw error;
    }
  }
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

// The proof files a work journal cites, by their own digest. They are any bytes a tool
// wrote, so they are identified by name and never parsed.
function citedProofs(root) {
  if (!existsSync(join(root, workLog))) return [];
  const rows = safeFile(root, workLog).toString().split('\n').filter((row) => row.trim());
  const shas = [...pinnedRefs(rows.map((row) => JSON.parse(row)))].sort();
  if (shas.some((sha) => !/^[a-f0-9]{64}$/.test(sha))) throw Error('Invalid pinned evidence reference');
  return shas.map((sha) => proofs + sha);
}
function verifyProof(root, name) {
  const sha = name.slice(proofs.length);
  if (!existsSync(join(root, name))) throw Error('Pinned evidence missing: ' + sha);
  if (checksum(safeFile(root, name)) !== sha) throw Error('Pinned evidence changed: ' + sha);
}

const starts = 'data/roadmap-starts/';
const startName = /^[a-f0-9]{64}\.claim(?:\.(?:executor|result))?$/;
const startFile = (name) => name.startsWith(starts) && startName.test(name.slice(starts.length));
function verifyStart(name, raw, workspace, names, source) {
  const record = JSON.parse(raw);
  if (!name.endsWith('.claim')) {
    const claim = name.slice(0, name.lastIndexOf('.'));
    if (!names.has(claim)) throw Error('Invalid launch outcome in backup');
    const row = JSON.parse(safeFile(source, claim));
    if (name.endsWith('.executor')) return verifyObservation(row, record);
    validateOutcome(row, record);
    if (row.bound) {
      if (!names.has(claim + '.executor')) throw Error('Missing launch evidence in backup');
      verifyObservation(row, JSON.parse(safeFile(source, claim + '.executor')), record);
    }
  } else if (
    record.state !== 'pending' ||
    !record.request ||
    !record.unit ||
    record.workspace !== workspace ||
    name !== starts + hash(record.request) + '.claim'
  )
    throw Error('Invalid launch receipt in backup');
  else verifyBoundClaim(record);
}
// Keep one lock order for both directions: launch ledger, roadmap, work store.
// The hold must survive a failure in any of the later readers, including the
// first attempt to parse the destination portfolio or lock its work journal.
export function withPrivateHistory(root, action, run) {
  return withStartLedger(root, (dir) => {
    if (action === 'backup') {
      if (restoreHold(root)) throw Error('Complete the interrupted restore before backup');
      const receipts = readdirSync(dir)
        .filter((n) => startName.test(n))
        .sort()
        .map((n) => starts + n);
      return run((enrollment, log, path) => save(root, enrollment, log, path, receipts));
    }
    if (action !== 'restore') throw Error('Unknown private history action');
    const unknown = join(dir, 'history.unknown');
    if (!existsSync(unknown))
      writeFileSync(unknown, 'Verify launch history before dispatch.\n', { flag: 'wx', mode: 0o600, flush: true });
    if (!lstatSync(unknown).isFile()) throw Error('Unsafe recovery marker');
    const result = run((enrollment, log, path) => install(root, enrollment, log, path, join(dir, 'restore.pending')));
    if (Number.isSafeInteger(result.launchClaims)) rmSync(unknown);
    return { ...result, launchHold: restoreHold(root) };
  });
}

export function backup(root, enrollment, log, path) {
  return withPrivateHistory(root, 'backup', (transfer) => transfer(enrollment, log, path));
}
export function restore(root, enrollment, log, path) {
  return withPrivateHistory(root, 'restore', (transfer) => transfer(enrollment, log, path));
}
function save(root, enrollment, log, path, receipts) {
  const dst = outside(root, path);
  if (existsSync(dst)) throw Error('Use a new backup directory');
  const temp = dst + '.tmp-' + randomUUID();
  const source = join(root, '.compose');
  const files = {};
  const names = [...baseFiles(enrollment.digest), ...receipts];
  const fileset = new Set(names);
  if (existsSync(join(source, folder))) {
    for (const file of readdirSync(join(source, folder))) if (day.test(file)) names.push(folder + file);
  }
  const cited = citedProofs(source);
  for (const name of cited) verifyProof(source, name);
  names.push(...cited);
  mkdirSync(temp, { mode: 0o700 });
  try {
    for (const name of names) {
      if (!existsSync(join(source, name))) continue;
      const raw = safeFile(source, name);
      verifyEvidence(name, raw, enrollment);
      if (startFile(name)) verifyStart(name, raw, enrollment.workspace, fileset, source);
      directory(temp, name);
      writeFileSync(join(temp, name), raw, { mode: 0o600, flag: 'wx', flush: true });
      files[name] = checksum(raw);
      if (checksum(safeFile(temp, name)) !== files[name]) throw Error('Backup readback failed');
    }
    const body = {
      version: 2,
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
function install(root, enrollment, log, path, marker) {
  const src = outside(root, path);
  if (realpathSync(src) !== src) throw Error('Unsafe backup path');
  const { checksum: expected, ...body } = JSON.parse(safeFile(src, 'manifest.json'));
  if (
    ![1, 2].includes(body.version) ||
    hash(body) !== expected ||
    body.enrollment !== enrollment.digest ||
    body.workspace !== enrollment.workspace ||
    body.journal !== (log.events.at(-1)?.checksum ?? null)
  )
    throw Error('Restore requires the matching enrollment and roadmap journal');
  const dest = join(root, '.compose');
  if (
    existsSync(marker) &&
    (realpathSync(marker) !== marker || !lstatSync(marker).isFile() || readFileSync(marker, 'utf8') !== expected)
  )
    throw Error('Resume the interrupted restore with its original backup');
  const pending = [];
  const fileset = new Set(Object.keys(body.files));
  const cited = new Set(fileset.has(workLog) ? citedProofs(src) : []);

  for (const [name, digest] of Object.entries(body.files)) {
    if (
      !baseFiles(enrollment.digest).includes(name) &&
      !(body.version === 2 && startFile(name)) &&
      !cited.has(name) &&
      !(name.startsWith(folder) && day.test(name.slice(folder.length)))
    )
      throw Error('Unexpected backup path');
    const raw = safeFile(src, name);
    if (checksum(raw) !== digest) throw Error('Corrupt backup: ' + name);
    verifyEvidence(name, raw, enrollment);
    if (startFile(name)) verifyStart(name, raw, enrollment.workspace, fileset, src);
    if (existsSync(join(dest, name))) {
      if (checksum(safeFile(dest, name)) !== digest) throw Error('Restore would replace existing data: ' + name);
    } else pending.push(name);
  }
  // A backup without a cited proof is refused, unless the exact file is already in place.
  for (const name of cited) verifyProof(fileset.has(name) ? src : dest, name);
  // Publish proofs before the journal that cites them, and claims before outcomes. An
  // interrupted restore still blocks fresh starts.
  pending.sort((a, b) => cited.has(b) - cited.has(a) || (a < b ? -1 : 1));
  if (pending.some(startFile) && !existsSync(marker)) {
    const staging = marker + '.' + randomUUID();
    try {
      writeFileSync(staging, expected, { flag: 'wx', mode: 0o600, flush: true });
      linkSync(staging, marker);
    } finally {
      rmSync(staging, { force: true });
    }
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
  const workEvents = workJournal(root).read().length;
  if (existsSync(marker)) rmSync(marker);
  return {
    launchClaims:
      body.version === 2 ? [...fileset].filter((name) => startFile(name) && name.endsWith('.claim')).length : null,
    verified: Object.keys(body.files).length,
    restored: pending.length,
    workEvents,
  };
}
