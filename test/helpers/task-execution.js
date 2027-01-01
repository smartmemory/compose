// A complete disposable job, event and workflow receipt. The same label was
// used by a different start. Keep its checkout out of this task.
import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

const put = (file, value) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
};
const lines = rows => rows.map(r => JSON.stringify(r) + '\n').join('');

export function attemptFiles(root, trees, unit = 'TEST-EXPORT-1', { unfinished, asOf = Date.now() } = {}) {
  const workspace = basename(root), step = 'export', run = 'test-run';
  const scope = { workspace, project: workspace, code: 'SHIP-1', version: 1, wave: 'TEST-WAVE', step, run, responsible: 'owner' };
  const started = Math.floor(asOf / 1000) - 500;
  const events = [], attempts = [];
  const jobs = [];
  put(join(root, 'docs/ROADMAP.md'), '### SHIP-1 — Send reports\n**Status:** PLANNED\n');
  put(join(root, 'docs/features/SHIP-1/feature.json'), { code: 'SHIP-1', status: 'PLANNED', description: 'Send reports' });
  for (const attempt of [1, 2]) {
    const seconds = started + attempt * 180;
    const at = new Date(seconds * 1000).toISOString();
    const receipt = { ...scope, attempt, checkAt: at };
    const mark = 'start-' + attempt, label = 'job-' + attempt, session = 'session-' + attempt;
    const file = join(root, 'ops/units', unit, label + '.job.json');
    put(file, { label, session, mark, scope: receipt, unit, engine: attempt === 2 ? 'codex' : 'claude',
      model: 'example-model', started_ts: seconds - attempt * 60, ...(attempt === 2 && { host: 'test-east' }),
      cmd: 'hidden-command', account: 'hidden-account', brief: '/private/brief' });
    jobs.push(file);
    attempts.push({ attempt, at, result: { roadmap: { ...receipt, jobMark: mark, unit } } });
    events.push({ scope: receipt, unit, label, session, mark, attempt: 0, at, ts: at, lane: 'shipping',
      source: 'detach_job', tool: 'launch.failed', idempotency_key: 'event-' + attempt, exit_code: 1 });
    const created = { event: 'created', at: seconds - 45, label, mark, path: '/private/test/checkout-' + attempt + '/reports',
      branch: 'feature/reports-' + attempt, head: String(attempt).repeat(40) };
    put(join(trees, label + '.jsonl'), lines([
      { ...created, mark: 'reused-name', branch: 'wrong-mark' },
      { ...created, label: 'other', branch: 'wrong-label' },
      { ...created, at: seconds + 999999, branch: 'future' },
      created, { ...created, at: seconds, event: 'removed' },
    ]));
  }
  const flow = join(root, '.stratum/ts/flows', run + '.json');
  const record = { id: run, steps: { export: { status: 'failed', attempts }, review: { status: 'pending' } } };
  if (unfinished) {
    const seconds = started + 370;
    const at = new Date(seconds * 1000).toISOString();
    const receipt = { ...scope, attempt: 3, checkAt: at };
    const job = { label: 'job-3', mark: 'start-3', session: 'session-3', scope: receipt, unit };
    put(join(root, 'ops/units', unit, 'job-3.job.json'), { ...job, started_ts: seconds - 3 });
    events.push({ ...job, attempt: 0, at, ts: at, lane: 'shipping', source: 'detach_job',
      tool: 'launch.' + unfinished, idempotency_key: 'event-3',
      ...(unfinished === 'running' && { pid: 2147483647, receipt: {}, evidence_id: 'ev:checked' }) });
    record.status = 'running';
    record.steps.export.status = 'ready';
    record.input = { roadmap: { ...receipt, jobMark: job.mark, unit } };
  }
  put(flow, record);
  put(join(root, '.compose/data/feature-events.jsonl'), lines(events));
  return { unit, jobs, flow, events };
}
