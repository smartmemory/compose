// Exercise the real development UI, service and queue writer. The writer and
// all of its sinks see only a temporary home and a disposable project.
import { execFileSync } from 'node:child_process';
import { test, expect } from '@playwright/test';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { makeSandbox } from '../scripts/flows/flow-env.mjs';
import { editableFlow } from './editable-flow.mjs';

const writer = process.env.COMPOSE_FLEET_OWNER_QUEUE || join(homedir(), '.claude', 'scripts', 'owner_queue.py');
const line = r => JSON.stringify(r) + '\n';
const unit = 'TEST-EXPORT-1';
const format = { id: 'test-format', unit, status: 'open', by: 'test_agent', options: ['CSV', 'PDF'],
  default: 'CSV', text: 'QUESTION: Which format should we ship?\nInclude account names in the header.' };
const date = { id: 'test-date', unit, status: 'open', by: 'test_agent', text: 'QUESTION: Which cutoff date?' };
const makeRun = attempt => ({ id: 'test-run', steps: {
  export: { status: 'failed', attempts: [{ attempt, at: new Date(Date.now() - 100000).toISOString() }] },
  review: { status: 'pending' },
} });
function projectEnv(sb, queue, ops, flows, claims) {
  return {
    COMPOSE_EFFORTS_OPS_ROOT: ops, COMPOSE_PROCESS_QUEUES_DIR: join(ops, 'queues'),
    COMPOSE_OWNER_QUEUE_FILE: queue, COMPOSE_FLEET_OWNER_QUEUE: writer,
    COMPOSE_DECISIONS_LEDGER: join(ops, 'ledger.md'),
    WAVE_CLAIMS_DIR: claims, STRATUM_STATE_ROOT: flows, SM_OWNER_QUEUE: queue,
    NOTIFY_SPOOL: join(sb.work, 'spool'), OWNER_QUEUE_OUTBOX: join(sb.work, 'outbox'),
    OPS_COMMIT_ON_WRITE: '0', OWNER_QUEUE_RECORDS: 'require', OWNER_QUEUE_RECORDS_ROOT: sb.ws,
    COMPOSE_RECORDS_ROOT: sb.ws, RECORDS_CLI: resolve('lib/records-cli.js'), RECORDS_NODE: process.execPath,
    // Let the real writer finish its log and notices before removing this private home.
    OWNER_QUEUE_NOTIFIER: '/usr/bin/true', OWNER_QUEUE_AFTER_CLOSE: 'inline',
  };
}
async function start(sb, config) {
  const saved = { ...process.env };
  try { Object.assign(process.env, config); return await editableFlow(sb); }
  finally {
    for (const key of Object.keys(config)) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
}
export async function project(page, body, { ready = false, prepare, openTask = true, localRun = false } = {}) {
  test.skip(!existsSync(writer), 'A local owner_queue.py is required for this write-through test');
  const sb = makeSandbox('test-decisions');
  let app;
  try {
    const ops = join(sb.ws, 'ops'), claims = join(sb.work, 'claims');
    const flows = localRun ? join(sb.ws, '.stratum/ts/flows') : join(sb.work, 'flows');
    for (const p of [flows, claims, 'queues', 'coordination', 'units/TEST-WAVE', 'units/' + unit, 'units/TEST-CHECK-1']) {
      mkdirSync(p.startsWith('/') ? p : join(ops, p), { recursive: true });
    }
    const queue = join(ops, 'coordination', 'owner-queue.jsonl');
    const now = Math.floor(Date.now() / 1000);
    const second = ready ? { ...format, unit: 'TEST-CHECK-1' } : format;
    writeFileSync(queue, line({ ...date, ts: now - 8000 }) + line({ ...second, ts: now - 4000 }));
    writeFileSync(join(ops, 'ledger.md'), '');
    writeFileSync(join(ops, 'units', unit, 'brief.md'), '# Export account balances\n');
    writeFileSync(join(ops, 'units', 'TEST-CHECK-1', 'brief.md'), '# Review the export\n');
    writeFileSync(join(ops, 'units/TEST-WAVE/wave.stratum.yaml'), JSON.stringify({
      flows: { wave: { steps: [{ id: 'export', do: 'BUILD unit=' + unit },
        { id: 'review', do: 'BUILD unit=TEST-CHECK-1', after: ['export'] }] } },
    }));
    writeFileSync(join(claims, 'TEST-WAVE.json'), JSON.stringify({ wave: 'TEST-WAVE', run_id: 'test-run', claims: {} }));
    const run = join(flows, 'test-run.json');
    const workflow = makeRun(2);
    if (ready) workflow.steps.export = { status: 'ready', attempts: [] };
    writeFileSync(run, JSON.stringify(workflow));
    const config = projectEnv(sb, queue, ops, flows, claims);
    const add = ({ id, by, text, unit, options = [] }) =>
      execFileSync('python3', ['-B', writer, 'add', '--quiet', '--id', id, '--by', by, '--text', text, '--unit', unit,
        ...options.flatMap(option => ['--option', option])], {
        env: { PATH: process.env.PATH, HOME: sb.home, ...config }, cwd: sb.ws, timeout: 15000,
      });
    if (prepare) {
      writeFileSync(queue, '');
      prepare({ add, queue, ops, claims, flows, ws: sb.ws, home: sb.home });
    }
    const launch = () => start(sb, config);
    app = await launch();
    await page.goto(app.base + '/?view=first');
    const task = page.getByRole('region', { name: 'Tasks waiting on a decision' }).getByRole('button', { name: /TEST-EXPORT-1/ });
    page.setDefaultTimeout(12000);
    const drawer = page.getByRole('dialog');
    if (openTask) {
      await expect(task).toBeVisible({ timeout: 30000 });
      await task.click();
      await expect(drawer).toContainText(ready ? 'Export account balances' : 'Attempt 2');
    }
    const read = () => readFileSync(queue, 'utf8').trim().split('\n').map(JSON.parse);
    const restart = async () => {
      const path = new URL(page.url()).search;
      app.stop();
      app = await launch();
      const workspace = page.waitForResponse(r => r.url().split('?')[0] === app.base + '/api/workspace');
      await page.goto(app.base + '/' + path);
      const restored = await workspace;
      expect(restored.ok()).toBe(true);
      expect((await restored.json()).id).toBe('ws');
    };
    const records = () => JSON.parse(readFileSync(join(sb.ws, '.compose/data/records.json'), 'utf8')).records;
    await body({ read, records, drawer, restart, queue, run, base: app.base, ws: sb.ws, openGate: app.openGate });
  } finally { app?.stop(); sb.remove(); }
}

export { line, format, date, makeRun, unit };
