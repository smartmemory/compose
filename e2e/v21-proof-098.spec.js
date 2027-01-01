// Flow 098, launch a filed unit: Launch, the unit, the confirmation, then the result or a refusal.
// The unit: the project, its approval, its plan and the host that starts the job are real code on throwaway records; the job is a stand-in.
import { test, expect } from '@playwright/test';
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readPlan } from '../lib/work-plan.js';
import { reviewedWorld } from '../test/helpers/reviewed-browser-world.js';
import { makeSandbox } from '../scripts/flows/flow-env.mjs';
import { editableFlow } from './editable-flow.mjs';
import { shot } from './v21-proof.mjs';

test.skip(process.env.COMPOSE_PACKAGED_UI !== '1', 'needs the built page');
test.setTimeout(60000);

/** The unit's question open in Launch, with the record it will change. */
async function unit(page, body) {
  const world = await reviewedWorld('normal');
  try {
    page.setDefaultTimeout(10000);
    const p = world.project;
    const picker = page.getByTestId('launch-popover');
    const open = async () => {
      await page.goto(world.base + '/?view=roadmap-map');
      await page.getByText('⋯', { exact: true }).click();
      await page.getByTestId('launch-popover-toggle').click();
      await expect(picker.getByTestId('launch-units-list')).toBeVisible({ timeout: 30000 });
    };
    const starts = () => world.sent.filter(s => /\/(start|launch)$/.test(s.path));
    const step = () => readPlan(p.root, p.plan.planId).steps.find(row => row.step === p.work);
    await open();
    await body({ world, p, picker, open, starts, step, choose: () => picker.getByTestId('launch-choose-unit-guide').click() });
  } finally { await world.stop(); }
}

test('a filed unit starts once, only after the confirmation, and its job stays on the plan', async ({ page }) => {
  await unit(page, async ({ p, picker, open, starts, step, choose }) => {
    const before = JSON.stringify(readPlan(p.root, p.plan.planId));
    await shot(page, '1-list');
    await choose();
    const question = picker.getByTestId('launch-confirm');
    await expect(question).toContainText(/Request [0-9a-f-]{36}/);
    await shot(page, '2-question');
    await picker.getByTestId('launch-back').click();
    await expect(picker.getByTestId('launch-units-list')).toBeVisible();
    expect([starts(), p.starts(), JSON.stringify(readPlan(p.root, p.plan.planId))]).toEqual([[], [], before]);

    await choose();
    const request = /Request ([0-9a-f-]{36})/.exec(await question.innerText())[1];
    await picker.getByTestId('launch-confirm-go').click();
    const result = picker.getByTestId('launch-result-ok');
    await expect(result).toContainText('Original worker verified', { timeout: 30000 });
    await shot(page, '3-started');
    expect(starts()).toHaveLength(1);
    expect(p.starts()).toHaveLength(1);
    expect(p.starts()[0]).toContain(request);
    const { job, state } = step();
    expect(state).toBe('RUNNING');
    await expect(result).toContainText(job.mark);

    await open();
    await expect(picker).toContainText('Jobs started here', { timeout: 20000 });
    await expect(picker.getByTestId('launch-choose-unit-guide')).toHaveCount(0);
    await shot(page, '4-after-reload');
    expect(p.starts()).toHaveLength(1);
    expect(step().job.mark).toBe(job.mark);
  });
});

test('a unit whose brief changed after the question is refused, and nothing starts', async ({ page }) => {
  await unit(page, async ({ p, picker, open, step, choose }) => {
    const brief = join(p.cfg.unitsDir, p.entry.id, 'brief.md');
    await choose();
    await expect(picker.getByTestId('launch-confirm')).toBeVisible();
    writeFileSync(brief, readFileSync(brief, 'utf8') + '\nAlso rewrite the examples.\n');
    await picker.getByTestId('launch-confirm-go').click();
    const refused = picker.getByTestId('launch-result-refused');
    await expect(refused).toBeVisible({ timeout: 30000 });
    await shot(page, '5-refused');
    expect(p.starts()).toEqual([]);
    expect(step().job ?? null).toBeNull();
    await expect(refused).toContainText('Reviewed launch input changed');
    await open();
    await expect(picker.getByTestId('launch-choose-unit-guide')).toBeVisible();
    await expect(picker).not.toContainText('Jobs started here');
    await shot(page, '6-refused-reload');
    expect(p.starts()).toEqual([]);
  });
});

/** A wave with one issued step, and a stand-in wave_plan.py that claims the step as the real one does and writes down its words. */
function seedWave(sb) {
  const at = (...parts) => join(sb.work, ...parts);
  const put = (file, value) => { mkdirSync(join(file, '..'), { recursive: true }); writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value)); };
  const root = realpathSync(sb.ws), calls = at('calls'), claims = at('claims/TEST-WAVE.json'), flow = at('flows/test-run.json');
  put(at('scripts/detach_job.py'), 'import sys\nsys.exit(9)\n');
  put(at('scripts/cadence_list.py'), 'print(\'{"decision": "pass", "line": "stand-in hold check"}\')\n');
  put(at('scripts/wave_plan.py'), `import hashlib, json, sys
open(${JSON.stringify(calls)}, "a").write(json.dumps(sys.argv[1:]) + "\\n")
brief = open(${JSON.stringify(at('ops/units/TEST-WAVE-A/brief.md'))}, "rb").read()
file = ${JSON.stringify(claims)}
doc = json.load(open(file))
doc["claims"]["export"] = {"status": "launched", "token": "one", "unit": "TEST-WAVE-A"}
json.dump(doc, open(file, "w"))
said = lambda flag: sys.argv[sys.argv.index(flag) + 1]
print(json.dumps({"label": said("--label"), "session": said("--session"), "brief_sha256": hashlib.sha256(brief).hexdigest()}))
`);
  put(at('ops/units/TEST-WAVE-A/brief.md'), '# TEST-WAVE-A\n\nmodel: sonnet\nwork-kind: fix-round\nwave: TEST-WAVE\n\n## Do\nFix the export header.\n');
  put(at('ops/units/TEST-WAVE/wave.stratum.yaml'), { version: 1, flows: { wave: { steps: [{ id: 'export', do: 'BUILD unit=TEST-WAVE-A brief=units/TEST-WAVE-A/brief.md' }] } } });
  put(at('ops/queues/test-units.json'), { units: { 'TEST-WAVE-A': { state: 'ready', dispatched_at: null, title: 'Wave step for the export', roadmap_id: 'RD-1' } } });
  put(claims, { wave: 'TEST-WAVE', run_id: 'test-run', claims: {} });
  put(flow, { status: 'running', steps: { export: { status: 'ready', dispatchToken: 'one' } } });
  put(join(root, '.compose/compose.json'), { ...JSON.parse(readFileSync(join(root, '.compose/compose.json'), 'utf8')), workspaceId: 'test-v21-098', paths: { roadmap: 'docs/ROADMAP.md' }, roadmap: { narrative: true } });
  put(join(root, '.compose/roadmap-portfolio.json'), { version: 1, products: [{ id: 'app', root: '.' }] });
  put(join(root, 'docs/features/RD-1/feature.json'), { code: 'RD-1', description: 'Balances export', status: 'PLANNED', commitment: 'active', level: 'feature', links: [] });
  put(at('fleet.sh'), '#!/bin/sh\necho \'{"ok":true,"data":{"count":0,"max":4,"jobs":[]}}\'\n');
  chmodSync(at('fleet.sh'), 0o755);
  const settings = { COMPOSE_FLEET_STRATUM_BIN: at('fleet.sh'), COMPOSE_PROCESS_QUEUES_DIR: at('ops/queues'), COMPOSE_LAUNCH_SCRIPTS_DIR: at('scripts'),
    COMPOSE_LAUNCH_CWD: sb.ws, COMPOSE_CADENCE_UI_DIR: 'none', COMPOSE_UNIT_INDEX_UNITS_DIR: at('ops/units'), COMPOSE_OWNER_QUEUE_FILE: at('ops/owner-queue.jsonl'),
    WAVE_CLAIMS_DIR: at('claims'), STRATUM_STATE_ROOT: at('flows'),
    COMPOSE_ROADMAP_POLICY: JSON.stringify({ root, workspace: 'test-v21-098', actor: 'planner', projects: { app: { records: 'docs/features' } } }) };
  const before = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]]));
  Object.assign(process.env, settings);
  return { calls: () => existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : [],
    restore: () => { for (const [key, value] of Object.entries(before)) if (value === undefined) delete process.env[key]; else process.env[key] = value; } };
}

test('an issued wave step starts once through the wave launcher and cannot be chosen again', async ({ page }) => {
  const sb = makeSandbox('test-v21-proof-098');
  let app, wave;
  try {
    wave = seedWave(sb);
    app = await editableFlow(sb);
    page.setDefaultTimeout(10000);
    const group = page.getByTestId('launch-group-units');
    const open = async () => {
      await page.goto(app.base + '/?view=first&tab=work');
      await page.getByTestId('header-overflow-trigger').click();
      await page.getByTestId('launch-popover-toggle').click();
      await expect(group.getByTestId('launch-units-list')).toBeVisible({ timeout: 30000 });
    };
    await open();
    await group.getByTestId('launch-choose-TEST-WAVE-A').click();
    await expect(group.getByTestId('launch-confirm')).toContainText('TEST-WAVE');
    await shot(page, '7-wave-question');
    expect(wave.calls()).toEqual([]);
    await group.getByTestId('launch-confirm-go').click();
    await expect(group.getByTestId('launch-result-ok')).toContainText('test-wave-a-sonnet', { timeout: 30000 });
    await shot(page, '8-wave-started');
    expect(wave.calls()).toHaveLength(1);
    expect(wave.calls()[0].slice(0, 4)).toEqual(['launch', 'TEST-WAVE', '--step', 'export']);
    await open();
    await expect(group.getByTestId('launch-choose-TEST-WAVE-A')).toHaveCount(0);
    await shot(page, '9-wave-reload');
    await expect(group).toContainText('Jobs started here');
    await expect(group).toContainText('TEST-WAVE-A');
    expect(wave.calls()).toHaveLength(1);
  } finally { await app?.stop(); wave?.restore(); sb.remove(); }
});
