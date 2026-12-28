/** Check the current row, then consider only the specific parts of the last
 * Cadence decision we can recheck. Never infer permission from a read error. */
import { lstat, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { currentHold, heldQueueIds } from '../lib/launch-scope.js';
import { readBelt } from './cadence-readiness.js';

const unavailable = 'Check that Cadence and Compose are reading the same work list and lane.';
const noReading = 'Cadence has no readable readiness snapshot. Check its data folder and run a scheduling pass.';

// An empty decision in the screen response could also be a malformed verdict
// or a unit judged in another lane. Only an actual absence counts as new.
async function unjudged(snapshot, evaluatedAt) {
  const info = await lstat(snapshot);
  if (!info.isFile()) throw Error(noReading);
  const doc = JSON.parse(await readFile(snapshot, 'utf8'));
  const units = doc.readiness?.units;
  if (!units || typeof units !== 'object' || Array.isArray(units)
      || new Date(doc.ts * 1000).toISOString() !== evaluatedAt) throw Error(noReading);
  const ids = new Set(Object.keys(units).map(key => key.slice(key.indexOf('/') + 1)));
  return id => !ids.has(id);
}

/** The scheduler also honors holds in queue tables, even across lanes. */
export async function queueHolds(dir) {
  const held = new Map();
  const checked = new Map();
  for (const name of await readdir(dir)) {
    if (!name.endsWith('.md')) continue;
    const path = join(dir, name);
    try {
      const info = await lstat(path);
      if (!info.isFile()) throw Error('not a plain file');
      const text = new TextDecoder('utf-8', { fatal: true }).decode(await readFile(path));
      for (const id of heldQueueIds(text)) held.set(id, 'Held in queues/' + name);
      checked.set('queues/' + name, info.mtimeMs);
    } catch (cause) {
      throw Object.assign(new Error('Cannot read the hold table in queues/' + name + '.', { cause }), { queueFile: name });
    }
  }
  return { held, checked };
}

// Cadence combines row flags, queue names and finally the free text of
// filed.md, in that order. Only discard a reason we positively rechecked.
async function holdsCleared(text, proof) {
  const parts = text.split('; ');
  for (const part of parts) {
    if (part.startsWith('filed.md: ')) return proof.newer('filed');
    if (/^queues\/[^/]+\.md$/.test(part)) {
      if (!proof.checkedQueue(part)) return false;
      continue;
    }
    const field = /^(state|stage|status)=(.+)$/.exec(part);
    const row = field ? { [field[1]]: field[2] } : { [part]: true };
    if (currentHold(row) !== part || !await proof.newer('row')) return false;
  }
  return true;
}

function cleared(reason, proof) {
  if (reason === 'no brief') return proof.newer('brief');
  if (reason.startsWith('held: ')) return holdsCleared(reason.slice(6), proof);
  // A retry must match the ended job and exact dispatch stamp. A different
  // job, an active claim or a still-live process is never excused.
  if (!proof.endedJob) return false;
  return (proof.dispatch && reason === 'claimed: dispatched ' + proof.dispatch)
    || reason === 'claimed: job file ' + proof.endedJob + '.job.json exited, row still ready';
}

export async function startDecisions(source) {
  if (!source) return null;
  try {
    const { status, body } = await readBelt(source.handler);
    if (status !== 200 || !Array.isArray(body?.units) || body.unread?.includes('units')) return () => unavailable;
    if (!body.evaluatedAt || body.unread?.includes('readiness')) return () => noReading;
    if (body.questionsRead === false) return () => 'Cadence could not read the open owner questions.';
    const { evaluatedAt, nextEvaluationAt } = body;
    const rows = new Map();
    for (const unit of body.units) rows.set(unit.id, rows.has(unit.id) ? null : unit);
    let pendingIds;
    return async (entry, proof) => {
      entry.cadence = { evaluatedAt, nextEvaluationAt };
      const unit = rows.get(entry.id);
      if (!unit || unit.lane !== entry.lane) return unavailable;
      if (unit.questions?.length) return 'owner ask ' + unit.questions.map(q => q.id || q.text).join(', ');
      const reasons = new Set([unit.blocker, ...(unit.blockers ?? []), unit.holdReason].filter(Boolean));
      if (unit.column === 'ready' && unit.decision === 'launchable' && !reasons.size) return null;
      if (entry.retry && ['authoring', 'review', 'fix'].includes(unit.column)
          && !unit.decision && !reasons.size) return null;
      if (unit.column !== 'ready' || body.questionsRead !== true) return [...reasons][0] || unavailable;
      if (unit.decision === 'blocked' && reasons.size) {
        for (const why of reasons) if (!await cleared(why, proof)) return why;
      } else if (unit.decision === null && !reasons.size) {
        try {
          pendingIds ??= unjudged(source.snapshot, evaluatedAt);
          if (!(await pendingIds)(unit.id)) return unavailable;
        } catch { return noReading; }
        if (!entry.retry && !await proof.newer('row') && !await proof.newer('brief')) return unavailable;
      } else return [...reasons][0] || unavailable;
      entry.cadence.rechecked = true;
      return null;
    };
  } catch { return () => 'Cadence could not read the queue. Check the scheduler and try again.'; }
}
