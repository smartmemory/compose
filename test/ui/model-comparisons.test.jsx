// tree-wide: copies the experiments under docs/features/COMP-MODEL-AB-DECISION
/**
 * COMP-ROOM-LEARNING, LEARNING-21: from Process to the page of model comparisons and back, over the real routes. The
 * project holds the runs kept in this repository and one small made-up comparison with missing values.
 */
import React from 'react';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { once } from 'node:events';
import express from 'express';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import ProcessView from '../../src/components/cockpit/ProcessView.jsx';
import { WorkspaceProvider } from '../../src/contexts/WorkspaceContext.jsx';
import { resetProcessPoller } from '../../src/lib/processPoller.js';
import { resetFleetPoller } from '../../src/lib/fleetPoller.js';
import { setPickedLane } from '../../src/lib/fleetProjects.js';
import { setRemoteMode } from '../../src/lib/wsUrl.js';
import { setWorkspaceId } from '../../src/lib/wsFetch.js';

const local = createRequire(join(process.cwd(), 'package.json'));
const FIX = join(process.cwd(), 'test/fixtures/process');
const KEPT = 'docs/features/COMP-MODEL-AB-DECISION/experiments';
const original = globalThis.fetch;
let root, server, origin, down;

const run = (configLabel, usd, extra) => ({
  configLabel, archetype: { id: 'debug', version: '7' }, candidateResolved: extra?.model ?? null,
  manifest: { fixtureGoal: 'Find the small fault', startedAt: '2026-12-02T10:00:00.000Z', artifact: '/private/place' },
  metrics: { cost: { usd, usdIsLowerBound: false, tokensIn: 0, tokensOut: 0, wallMs: 90000 }, outcome: { completed: true }, stage: null }, ...extra,
});

beforeAll(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'test_model_page_')));
  cpSync(join(process.cwd(), KEPT), join(root, KEPT), { recursive: true });
  // The kept comparison has only its summary; its single runs are made up here.
  Object.entries({
    'codex-standard': ['codex', [[0.36, 5], [0.16, 7], [0.14, 6], [0.34, 5], [0.18, 6]]],
    'opus-standard': ['claude', [[1.13, 7], [0.6, 7], [0.45, 7], [0.51, 7], [0.48, 7]]],
    'sonnet-fast': ['claude', [[0.48, 6], [0.17, 7], [0.2, 7], [0.17, 7], [0.16, 6]]],
  }).forEach(([side, [provider, runs]]) => runs.forEach(([usd, passed], i) => {
    const name = `discriminate-debug_${side}_rep${i + 1}`;
    const dir = join(root, KEPT, 'discriminate-debug-exp/runs', name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${name}.json`), JSON.stringify({
      runId: name, configLabel: side, rep: i + 1, archetype: { id: 'debug', version: '2' },
      candidateResolved: { provider, modelID: `${side}-model`, effort: 'medium' },
      metrics: {
        cost: { usd, tokensIn: 1000, tokensOut: 100, wallMs: 60000 }, outcome: { completed: true },
        stage: { accuracy: passed / 8, oracle: 'debug', oracleVersion: '2', canaryOk: true, mechanismEngaged: true, oracleError: null, detail: { failed: [], passed, total: 8 } },
      },
    }));
  }));
  [run('left', 0.4), run('left', null), run('right', 0.1)].forEach((r, i) => {
    const dir = join(root, 'experiments/small-exp/runs', `secret-${i}`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `secret-${i}.json`), JSON.stringify(r));
  });
  const app = express();
  const workspace = { root, id: 'shop' };
  app.use((req, res, next) => { req.workspace = workspace; next(); });
  app.get('/api/workspace', (req, res) => res.json(workspace));
  app.get('/api/health', (req, res) => res.json({ remote: false }));
  app.get('/api/fleet', (req, res) => res.json({ sources: {} }));
  app.use('/api/process/comparisons', (req, res, next) => (down ? res.sendStatus(503) : next()));
  local('./server/model-comparisons.js').attachModelComparisons(app);
  local('./server/process-routes.js').attachProcessRoutes(app, { projectRoot: () => FIX, warn: () => {}, info: () => {}, sources: {
    statusDir: join(FIX, 'out'), queuesDir: join(FIX, 'queues'), extra: [], historyFile: join(FIX, 'kpi-history.jsonl') } });
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = 'http://127.0.0.1:' + server.address().port;
}, 30000);
afterAll(() => { server?.closeAllConnections(); server?.close(); rmSync(root, { recursive: true, force: true }); });
beforeEach(() => {
  down = false;
  globalThis.fetch = (url, options) => original(new URL(url, origin).href, options);
  resetProcessPoller(); resetFleetPoller(); setPickedLane('main');
  window.history.replaceState(null, '', '/?view=process');
});
afterEach(() => {
  cleanup(); setRemoteMode(false); setWorkspaceId(null); resetProcessPoller(); resetFleetPoller(); setPickedLane(null);
  globalThis.fetch = original;
});

const show = () => render(<WorkspaceProvider><ProcessView /></WorkspaceProvider>);
const entry = () => screen.findByRole('button', { name: /^Model comparisons/ }, { timeout: 10000 });
const page = () => screen.getByRole('button', { name: 'Back to Process' }).closest('section');
const comparison = (name) => screen.findByRole('article', { name: 'Comparison ' + name }, { timeout: 10000 });

it('opens a page of its own, says what is known, and comes back to where the reader was', async () => {
  show();
  const view = await screen.findByTestId('process-view');
  const way = await entry();
  view.scrollTop = 140;
  way.focus();
  fireEvent.click(way);
  const real = within(await comparison('discriminate-debug'));
  expect(new URLSearchParams(window.location.search).get('modelComparisons')).toBe('all');
  expect(view.classList.contains('hidden')).toBe(true);
  expect(real.getByText(/version 2/)).toBeTruthy();
  expect(real.getAllByText('5 of 5 runs finished')).toHaveLength(3);
  expect(within(real.getByRole('group', { name: 'Quality: checks passed' })).getByText(/No side named: tie between/)).toBeTruthy();
  const cost = within(real.getByRole('group', { name: 'Cost per run' }));
  expect(cost.getAllByText(/^from .* · 5 runs/).length).toBeGreaterThan(0);
  expect(cost.getByText(/has the lowest typical value in these runs|No side named/)).toBeTruthy();
  expect(within(real.getByRole('group', { name: 'Tokens read per run' })).getByText(/No side named: providers do not count/)).toBeTruthy();
  expect(page().textContent).toContain('Nothing on this page changes it.');
  expect(page().textContent).not.toMatch(/secret|private|_rep\d|better|best|winner|recommend|because/i);
  expect(within(page()).queryByRole('button', { name: /apply|use|start|run|approve/i })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Back to Process' }));
  await waitFor(() => expect(view.classList.contains('hidden')).toBe(false));
  expect(window.location.search).toBe('?view=process');
  await waitFor(() => expect(document.activeElement).toBe(way));
  expect(view.scrollTop).toBe(140);
  act(() => { window.history.forward(); });
  await comparison('discriminate-debug');
}, 30000);

it('shows a missing value as missing and names no side from two runs', async () => {
  window.history.replaceState(null, '', '/?view=process&modelComparisons=all');
  show();
  const small = within(await comparison('small'));
  const cost = within(small.getByRole('group', { name: 'Cost per run' }));
  expect(cost.getAllByText(/1 run · too few for a typical value, 5 needed/)).toHaveLength(2);
  expect(cost.getByText(/1 not recorded/)).toBeTruthy();
  expect(cost.getByText(/No side named: too few runs of left, right, 5 needed/)).toBeTruthy();
  expect(within(small.getByRole('group', { name: 'Quality: checks passed' })).getAllByText('unknown')).toHaveLength(2);
  expect(small.queryByRole('group', { name: /Tokens/ })).toBeNull();
  expect(small.getAllByText('Model not recorded')).toHaveLength(2);
  // Opened from a copied address: Back still leads to Process.
  fireEvent.click(screen.getByRole('button', { name: 'Back to Process' }));
  await entry();
  expect(window.location.search).toBe('?view=process');
}, 30000);

it('says that a failed reading is not an empty one, and reads again', async () => {
  down = true;
  window.history.replaceState(null, '', '/?view=process&modelComparisons=all');
  show();
  expect((await screen.findByText(/^The comparisons could not be read/, {}, { timeout: 10000 })).textContent).toMatch(/could not be read.*does not mean there are none/);
  down = false;
  fireEvent.click(screen.getByRole('button', { name: 'Read again' }));
  await comparison('small');
}, 30000);

it('is not there from a remote page', async () => {
  setRemoteMode(true);
  window.history.replaceState(null, '', '/?view=process&modelComparisons=all');
  show();
  await screen.findByTestId('process-page-main', {}, { timeout: 10000 });
  expect(screen.queryByRole('button', { name: /^Model comparisons/ })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Back to Process' })).toBeNull();
}, 30000);
