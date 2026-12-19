// Portable observations for a clone. Never project a command, a launch account,
// private evidence, free-form work detail or a host permission into Git.
import { existsSync, readFileSync, realpathSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { workJournal } from './work-journal.js';
import { eventsOf } from './roadmap-reader/history.js';
import { hash, bytes } from './roadmap-journal.js';

const token = (value) => {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9:_.@+-]{1,180}$/.test(value))
    throw Error('Review nonportable history field');
  return value;
};

function readIfPresent(file) {
  if (!existsSync(file)) return null;
  if (realpathSync(file) !== file) throw Error('Unsafe history source');
  return readFileSync(file, 'utf8');
}

function selectedReceipt({ receipt, command }) {
  const { subject, actor, at, event, version, outcome, operationDigest } = receipt;
  const { workspace, project, work } = subject;
  return {
    workspace: token(workspace),
    project: token(project),
    work: token(work),
    actor: token(actor),
    at: token(at),
    event: token(event),
    version,
    operation: token(command.change.op),
    outcome: token(outcome),
    operationDigest: token(operationDigest),
  };
}

function lifecycleRows(text) {
  const { events, invalid } = eventsOf(text);
  if (invalid) throw Error('Invalid lifecycle entries. Repair before exporting.');
  return events.map(({ tool, ts, code, actor, from, to }) => ({
    tool,
    ts: token(ts),
    code: token(code),
    actor: actor && token(actor),
    from: from && token(from),
    to: to && token(to),
  }));
}

// Monotone snapshots. A new machine with missing local logs cannot erase earlier events.
function publish(root, dir, name, data, appendOnly = true) {
  const file = join(dir, name + '.json');
  const previous = readIfPresent(file);
  if (previous) {
    const old = JSON.parse(previous);
    if (
      old.enrollment !== data.enrollment ||
      old.workspace !== data.workspace ||
      (appendOnly && hash(old.events) !== hash(data.events.slice(0, old.events.length)))
    )
      throw Error('Portable ' + name + ' history diverged. Reconcile the private source first.');
  }
  const text = JSON.stringify(data, null, 2) + '\n';
  if (previous === text) return;
  const tmp = join(root, '.compose', '.history-' + randomUUID());
  try {
    writeFileSync(tmp, text, { mode: 0o600, flag: 'wx', flush: true });
    renameSync(tmp, file);
  } finally {
    rmSync(tmp, { force: true });
  }
}

export function exportHistory(root, enrollment) {
  const dir = join(root, '.compose/history'),
    local = join(root, '.compose/data');
  if (!existsSync(dir)) mkdirSync(dir, { mode: 0o700 });
  if (realpathSync(dir) !== dir) throw Error('Unsafe history directory');
  const meta = { version: 1, workspace: enrollment.workspace, enrollment: enrollment.digest };
  const result = {};
  const text = readIfPresent(join(local, 'feature-events.jsonl'));
  if (text !== null) {
    const events = lifecycleRows(text);
    publish(root, dir, 'lifecycle', { ...meta, events });
    result.lifecycle = events.length;
  }
  const store = workJournal(root);
  if (existsSync(store.journal)) {
    if (realpathSync(store.journal) !== store.journal) throw Error('Unsafe work journal');
    const events = store.read().map(selectedReceipt);
    if (events.some((e) => e.workspace !== meta.workspace)) throw Error('Unrelated work events');
    publish(root, dir, 'work', { ...meta, events });
    result.work = events.length;
  }
  const config = bytes(join(local, 'work-control/policy.json'));
  if (config) {
    const { workspace, project, roadmapProject, controller, maxMinutes, policyRevision } = JSON.parse(config);
    if (workspace !== meta.workspace || !Number.isFinite(maxMinutes)) throw Error('Invalid work policy');
    const policy = {
      project: token(project),
      roadmapProject: token(roadmapProject ?? project),
      controller: token(controller),
      maxMinutes,
      policyRevision: token(policyRevision),
    };
    publish(root, dir, 'workflow', { ...meta, policy }, false);
    result.workflow = true;
  }
  return result;
}

export function portableHistory(root, enrollment) {
  const file = join(root, '.compose/history/lifecycle.json');
  const raw = readIfPresent(file);
  if (!raw) return null;
  const data = JSON.parse(raw);
  if (
    data.version !== 1 ||
    data.enrollment !== enrollment.digest ||
    data.workspace !== enrollment.workspace ||
    !Array.isArray(data.events)
  )
    throw Error('Invalid portable history');
  const events = lifecycleRows(data.events.map((e) => JSON.stringify(e)).join('\n'));
  if (hash(events) !== hash(data.events)) throw Error('Invalid portable history entries');
  return { events, hasLog: true, invalid: 0 };
}
