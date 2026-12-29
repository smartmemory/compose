// Write a valid job, launch observation and independent workflow result.
// The build begins after the request. Its lane shares a name with a separate task.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { recordLaunchEvent } from '../lib/launch-events.js';

export function addLaunch(root, { visit }) {
  const save = (path, data) => {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(data));
  };
  const time = minute => new Date(visit.from + minute * 60_000).toISOString();
  const code = 'TEST-REPORT', run = 'test-run', unit = 'TEST-IMPORT';
  const project = 'app', label = 'test-import', mark = 'test-mark';
  const scope = { version: 1, workspace: visit.workspace, project, code, run, step: 'import',
    wave: 'winter', attempt: 1, responsible: 'reviewer', checkAt: time(2) };
  const job = { scope, unit, label, mark, session: 'test-worker' };
  save('.compose/roadmap-portfolio.json', { version: 1, products: [{ id: project, root: '.' }] });
  save('docs/features/' + code + '/feature.json', {
    code, description: 'Import accounts', status: 'IN_PROGRESS', level: 'feature', links: [], priority: 'P2',
  });
  save('ops/units/' + unit + '/' + label + '.job.json', {
    ...job, lane: 'TEST-EXPORT', started_ts: Date.parse(time(3)) / 1000, host: 'test-host',
  });
  save('.stratum/ts/flows/' + run + '.json', { id: run, steps: { import: { attempts: [
    { attempt: 1, at: time(4), result: { roadmap: { ...scope, jobMark: mark, unit } } },
  ] } } });
  const result = recordLaunchEvent(root, {
    ...job, tool: 'launch.requested', attempt: 0, source: 'detach_job', idempotency_key: 'test-request',
    ts: time(2), launched_at: time(2), model: null, engine: 'test', pid: 1,
    brief: join(root, 'brief.md'), report: join(root, 'report.md'),
  });
  if (result.status !== 'written') throw Error(JSON.stringify(result.errors || result.status));
}
