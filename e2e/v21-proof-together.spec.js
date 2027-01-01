// One project in which a disagreement, a source that cannot be read, a running job, a hold and a landing exist together.
// Every page that tells of them is opened and compared: none may say something that another one contradicts.
import { test, expect } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { effortsOps, ledger, save } from '../test/helpers/v21-monitor-paths-ops.js';
import { fleetTools } from '../test/helpers/v21-monitor-paths-fleet.js';
import { serve, watch } from '../test/helpers/v21-monitor-paths-server.js';
import { shot } from './v21-proof.mjs';

test.skip(process.env.COMPOSE_PACKAGED_UI !== '1', 'needs the built page');
test.setTimeout(120000);

let app, plain;
const ago = hours => new Date(Date.now() - hours * 3600_000).toISOString();
// The disagreement: the roadmap row says PLANNED, the record of the same item says IN_PROGRESS.
function disagreement(sb) {
  for (const [code, status, description] of [['TEST-DIFF-1', 'IN_PROGRESS', 'Export totals'], ['TEST-SAME-2', 'PLANNED', 'Import customers']]) {
    mkdirSync(join(sb.ws, 'docs/features', code), { recursive: true });
    save(join(sb.ws, 'docs/features', code, 'feature.json'), { code, description, status });
  }
  save(join(sb.ws, 'ROADMAP.md'), '# Roadmap\n\n## Phase 1\n\n| # | Feature | Item | Status |\n|---|---|---|---|\n'
    + '| 1 | TEST-DIFF-1 | Export totals | PLANNED |\n| 2 | TEST-SAME-2 | Import customers | PLANNED |\n');
}
function prepare(sb) {
  const fixture = effortsOps(sb), tools = fleetTools(sb);
  disagreement(sb);
  // The hold, the landing and the job, in one list of work.
  save(join(fixture.ops, 'queues/mp-units.json'), { units: {
    'MP-ALONE-8': { title: 'Fixture unit held for a check', state: 'held', held_reason: 'fixture missing', dispatched_at: ago(4), held_at: ago(3) },
    'MP-EXTRACT-1': { title: 'Extract the totals', state: 'landed', landed_at: ago(1), dispatched_at: ago(5) },
    'MP-SOLO-7': { title: 'Write the header', state: 'building', dispatched_at: ago(2) },
  } });
  const run = join(fixture.flows, 'mp-run.json'), flow = JSON.parse(readFileSync(run, 'utf8'));
  flow.status = 'running';
  flow.steps.solo = { status: 'running', dispatchToken: 'one', attempts: [{ attempt: 1, at: ago(2) }] };
  save(run, flow);
  save(join(fixture.claims, 'MP-WAVE.json'), { wave: 'MP-WAVE', run_id: 'mp-run', claims: { solo: { status: 'launched', token: 'one', unit: 'MP-SOLO-7', label: 'mp-solo-7-sonnet', at: ago(2) } } });
  // Its program is this test, so the job really runs.
  mkdirSync(join(fixture.ops, 'units/MP-SOLO-7'), { recursive: true });
  save(join(fixture.ops, 'units/MP-SOLO-7/mp-solo-7-sonnet.job.json'), { pid: process.pid, started_ts: Math.floor(Date.now() / 1000 - process.uptime()) });
  save(tools.files.fleet, { count: 1, max: 4, jobs: [{ session: 'mp', label: 'mp-solo-7-sonnet', pid: 4242 }] });
  save(tools.files.belt, { generatedAt: new Date().toISOString(), readiness: { launchable: 0, ready: 0 }, errors: [], units: [] });
  // The source that cannot be read: the list of work of a second lane.
  writeFileSync(join(fixture.ops, 'queues/audit-units.json'), '{');
  ledger(sb.ws, [{ hoursAgo: 5, text: 'MP-EXTRACT-1 started' }, { hoursAgo: 3, text: 'MP-ALONE-8 held: fixture missing' }, { hoursAgo: 1, text: 'MP-EXTRACT-1 LANDED' }]);
  return { ...fixture, env: { ...fixture.env, ...tools.env } };
}

test.beforeAll(async () => { app = await serve('test-v21-together', prepare); });
test.afterAll(async () => { await app?.stop(); await plain?.stop(); });

const main = page => page.locator('body');
async function room(page, name) {
  await page.goto(app.base + '/?view=first');
  await page.locator('nav, aside').getByRole('button', { name, exact: true }).first().click();
}
const files = () => ['ROADMAP.md', 'docs/features/TEST-DIFF-1/feature.json'].map(name => readFileSync(join(app.sb.ws, name), 'utf8'));

test('the pages agree on the hold, the job, the landing, the unread source and the status', async ({ page }) => {
  const seen = watch(page), before = files();
  await page.setViewportSize({ width: 1440, height: 1000 });
  const says = async (...words) => { for (const word of words) await expect(main(page)).toContainText(word, { timeout: 10000 }); };

  await page.goto(app.base + '/?view=first');
  await says('1 held effort', '1 held step', '1 landing', 'Incomplete sources · stamps', 'Partial queue coverage', '1 busy');
  await shot(page, '1-monitor');
  await page.reload();
  await says('1 held effort', '1 landing', 'Incomplete sources · stamps');

  await room(page, 'Flow');
  await says('1 step · 1 held', '7 steps · 3 waiting · 1 in progress', 'Incomplete sources · stamps');
  await shot(page, '2-flow');

  await room(page, 'Day');
  await says('stuck 1 · moving 1 · landed 1', 'counts are a lower bound', 'The work of audit could not be read');
  await shot(page, '3-day');

  await room(page, 'Projects');
  await says('1 working', 'The work of audit could not be read');
  await shot(page, '4-projects');

  await room(page, 'Fleet');
  await says('1 / 4', '3 of 4 slots free', 'mp · mp-solo-7-sonnet', 'Incomplete sources · stamps');
  await shot(page, '5-fleet');

  await room(page, 'Review');
  await says('ROADMAP says PLANNED, feature.json says IN_PROGRESS');
  await shot(page, '6-review');

  await page.goto(app.base + '/?view=roadmap-map');
  await page.getByRole('button', { name: 'List', exact: true }).or(page.getByRole('tab', { name: 'List', exact: true })).first().click();
  const row = page.getByRole('button').filter({ hasText: 'TEST-DIFF-1 · Feature' });
  await expect(row).toContainText(/Export totals\s*In progress/);
  await shot(page, '7-list');

  expect(files()).toEqual(before);
  expect(seen).toEqual({ writes: [], faults: [] });
});

test('Review does not call the landing unknown that Monitor counts', async ({ page }) => {
  await room(page, 'Review');
  const part = page.getByTestId('review-evidence');
  await expect(part).not.toContainText('Reading what is under review');
  await expect(part).toContainText('A landing recorded elsewhere stands on Monitor and Day.');
  await expect(part).not.toContainText('what landed is unknown', { timeout: 2000 });
  await shot(page, '9-review-empty');
});

const DISAGREE = 'TEST-DIFF-1: Not started in the file, In progress in the record.';
test('a project without operations names the disagreement on Monitor', async ({ page }) => {
  plain = await serve('test-v21-together-plain', sb => { disagreement(sb); return {}; });
  await page.goto(plain.base + '/?view=first');
  await expect(main(page)).toContainText(DISAGREE, { timeout: 10000 });
  await shot(page, '8-plain-monitor');
});

test('Monitor names the disagreement in a project that also has a job and a hold', async ({ page }) => {
  await page.goto(app.base + '/?view=first');
  await expect(main(page)).toContainText('1 held effort', { timeout: 10000 });
  await expect(main(page)).toContainText(DISAGREE, { timeout: 4000 });
  await shot(page, '10-monitor-differs');
  await page.getByTestId('roadmap-differs').getByRole('button', { name: 'Open Review' }).click();
  await expect(main(page)).toContainText('ROADMAP says PLANNED, feature.json says IN_PROGRESS');
});
