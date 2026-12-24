/**
 * COMP-V2-ACCEPTANCE-FIXES-1, row 064: from a trend on the Process page to the lessons and runs of that lane, and back.
 * Real routes (Process, lesson evidence, Stratum's runs list) over a disposable flow store; nothing is stubbed but the origin.
 */
import React from 'react';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { once } from 'node:events';
import express from 'express';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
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
const original = globalThis.fetch;
const TRENDS = ['Waiting share', 'First-pass CLEAN', 'Review rounds / unit', 'Gate min / land', 'Std-process feeds'];
let parent, ids, server, origin, stratumDown;

/** What the engine stores for a run started for a work item: its id in the run's input. */
function nameWork(runId, featureCode) {
  const file = join(parent, 'flows', `${runId}.json`);
  const stored = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify({ ...stored, input: { ...stored.input, featureCode } }));
}

beforeAll(async () => {
  parent = realpathSync(mkdtempSync(join(tmpdir(), 'test_lesson_ui_')));
  ids = JSON.parse(execFileSync(process.execPath, ['test/ui/lesson-runs.mjs', parent], { encoding: 'utf8' }));
  for (const id of [ids.source, ids.success, ids.failure]) nameWork(id, 'FX-FULL');
  vi.stubEnv('STRATUM_STATE_ROOT', join(parent, 'flows'));
  vi.stubEnv('STRATUM_GUARDS_DIR', join(parent, 'guards'));
  const app = express();
  const workspace = { root: join(parent, 'test-history'), id: 'test-history' };
  app.use((req, res, next) => { req.workspace = workspace; next(); });
  app.get('/api/workspace', (req, res) => res.json(workspace));
  app.get('/api/health', (req, res) => res.json({ remote: false }));
  app.get('/api/fleet', (req, res) => res.json({ sources: {} }));
  app.use('/api/stratum-ui', (req, res, next) => (stratumDown ? res.status(503).json({ error: { message: 'down' } }) : next()));
  await local('./server/stratum-ui-routes.js').attachStratumUiRoutes(app,
    { uiDir: local('./lib/stratum-ui-link.js').resolveStratumUiDir(), env: { STRATUM_STATE_ROOT: join(parent, 'flows') } });
  local('./server/lesson-evidence.js').attachLessonEvidence(app);
  local('./server/process-routes.js').attachProcessRoutes(app, { projectRoot: () => FIX, warn: () => {}, info: () => {}, sources: {
    statusDir: join(FIX, 'out'), queuesDir: join(FIX, 'queues'), extra: [], historyFile: join(FIX, 'kpi-history.jsonl') } });
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = 'http://127.0.0.1:' + server.address().port;
}, 30000);
afterAll(() => {
  vi.unstubAllEnvs();
  server?.closeAllConnections();
  server?.close();
  rmSync(parent, { recursive: true, force: true });
});
beforeEach(() => {
  stratumDown = false;
  globalThis.fetch = (url, options) => original(new URL(url, origin).href, options);
  resetProcessPoller(); resetFleetPoller(); setPickedLane(null);
  window.history.replaceState(null, '', '/?view=process');
});
afterEach(() => {
  cleanup(); setRemoteMode(false); setWorkspaceId(null); resetProcessPoller(); resetFleetPoller();
  globalThis.fetch = original;
});

async function open(lane) {
  setPickedLane(lane);
  render(<WorkspaceProvider><ProcessView /></WorkspaceProvider>);
  await screen.findByTestId(`process-page-${lane}`, {}, { timeout: 10000 });
}
const way = (trend) => screen.getByRole('button', { name: `Lessons and runs for ${trend}` });
const panel = () => screen.findByRole('region', { name: /^Lessons and runs/ });
const settled = async () => { const p = await panel(); await waitFor(() => expect(within(p).queryByRole('status')).toBeNull(), { timeout: 12000 }); return p; };

it('goes from every trend to the lane it shows and carries lane and trend in the address', async () => {
  await open('main');
  for (const trend of TRENDS) expect(way(trend)).toBeTruthy();
  fireEvent.click(way('Review rounds / unit'));
  const p = await settled();
  expect(new URLSearchParams(window.location.search).get('lessonsLane')).toBe('main');
  expect(p.textContent).toContain('main');
  expect(p.textContent).toContain('Review rounds / unit');
  expect(within(within(p).getByRole('list', { name: 'Runs of this lane' })).getAllByRole('listitem')).toHaveLength(3);
  expect(within(p).getAllByText(/Active receipt/)).toHaveLength(1);
  expect(p.textContent).toContain('1 run names no work item, so its lane is not known.');
}, 30000);

it('says so when the lane has no lesson and no run, and does not lend it the ones of another lane', async () => {
  await open('hub');
  fireEvent.click(way('Waiting share'));
  const p = await settled();
  expect(p.textContent).toContain('No lesson is recorded for this lane.');
  expect(p.textContent).toContain('No run is recorded for this lane.');
  expect(p.textContent).toContain('1 lesson belongs to runs of other lanes.');
  expect(within(p).queryByText(/Active receipt/)).toBeNull();
}, 30000);

it('comes back to the same place: address, scroll, pressed trend and picked lane', async () => {
  await open('main');
  const view = screen.getByTestId('process-view');
  view.scrollTop = 170;
  way('Gate min / land').focus();
  fireEvent.click(way('Gate min / land'));
  const p = await settled();
  view.scrollTop = 0;
  fireEvent.click(within(p).getByRole('button', { name: 'Back to Process' }));
  await waitFor(() => expect(screen.queryByRole('region', { name: /^Lessons and runs/ })).toBeNull());
  expect(window.location.search).toBe('?view=process');
  expect(document.activeElement).toBe(way('Gate min / land'));
  expect(view.scrollTop).toBe(170);
  expect(screen.getByTestId('process-page-main')).toBeTruthy();
  // The browser's own Forward and Back make the same way.
  act(() => { window.history.forward(); });
  await settled();
  act(() => { window.history.back(); });
  await waitFor(() => expect(document.activeElement).toBe(way('Gate min / land')));
  expect(view.scrollTop).toBe(170);
}, 30000);

it('opens from a copied address, and Back leads to Process though there is nothing to go back to', async () => {
  window.history.replaceState(null, '', '/?view=process&lessonsLane=main&lessonsTrend=gate_minutes');
  render(<WorkspaceProvider><ProcessView /></WorkspaceProvider>);
  const p = await settled();
  fireEvent.click(within(p).getByRole('button', { name: 'Back to Process' }));
  await waitFor(() => expect(screen.queryByRole('region', { name: /^Lessons and runs/ })).toBeNull());
  expect(window.location.search).toBe('?view=process');
}, 30000);

it('says what could not be read instead of saying there is none', async () => {
  stratumDown = true;
  await open('main');
  fireEvent.click(way('Waiting share'));
  const p = await settled();
  expect(within(p).getByRole('alert').textContent).toContain('could not be read');
  expect(p.textContent).not.toContain('No lesson is recorded');
  expect(p.textContent).not.toContain('No run is recorded');
  stratumDown = false;
  fireEvent.click(within(p).getByRole('button', { name: 'Read again' }));
  await within(p).findByRole('list', { name: 'Runs of this lane' }, { timeout: 12000 });
  expect(within(p).queryByRole('alert')).toBeNull();
}, 30000);

it('says a lane without its own readings has none, not that it has no lesson', async () => {
  window.history.replaceState(null, '', '/?view=process&lessonsLane=nowhere&lessonsTrend=standard');
  render(<WorkspaceProvider><ProcessView /></WorkspaceProvider>);
  const p = await settled();
  expect(p.textContent).toContain('no work item is recorded for this lane');
  expect(p.textContent).not.toContain('No lesson is recorded');
}, 30000);

it('offers no way from a remote page, where neither lessons nor runs may be read', async () => {
  await open('main');
  expect(way('Waiting share')).toBeTruthy();
  cleanup();
  setRemoteMode(true);
  render(<ProcessView />);
  await screen.findByTestId('process-page-main');
  expect(screen.queryByRole('button', { name: /^Lessons and runs for/ })).toBeNull();
}, 30000);
