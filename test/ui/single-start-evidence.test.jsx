// Exercise the actual review, request and refusal over loopback. The feature claim prevents a worker from running.
import React from 'react';
import express from 'express';
import { once } from 'node:events';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { getSensitiveToken, setSensitiveToken } from '../../src/lib/compose-api.js';
import { getWorkspaceId, setWorkspaceId } from '../../src/lib/wsFetch.js';
import { forgetStart, look, noteStart, useStartReceipts } from '../../src/lib/startReceipts.js';
import StartBuildPopover from '../../src/components/vision/StartBuildPopover.jsx';
import BuildAllGsdControl from '../../src/components/cockpit/BuildAllGsdControl.jsx';
import { DialogProvider } from '../../src/components/ui/DialogProvider.jsx';
import { LinkReview } from '../../src/components/roadmap/reader/LinkReview.jsx';
import BuildsTab from '../../src/mobile/tabs/BuildsTab.jsx';
import { useActiveBuild } from '../../src/mobile/hooks/useActiveBuild.js';

const load = createRequire(join(process.cwd(), 'package.json'));
const { attachBuildRoutes } = load('./server/build-routes.js');
const { recordBuildStart } = load('./lib/build-start-receipts.js');
const { attachBuildWorkReadRoutes } = load('./server/build-work-read.js');
const { claimBuildStart } = load('./lib/build-start-claim.js');
const { capture } = load('./lib/roadmap-reader/snapshot.js');
const { projectRoadmap } = load('./lib/roadmap-reader/relationships.js');

function sample(root) {
  const put = (file, value) => {
    mkdirSync(join(root, file, '..'), { recursive: true });
    writeFileSync(join(root, file), typeof value === 'string' ? value : JSON.stringify(value));
  };
  put('.compose/compose.json', { workspaceId: 'test-single', paths: { roadmap: 'docs/ROADMAP.md' } });
  put('docs/ROADMAP.md', '### TASK-1 — Work\n**Status:** PLANNED\n\n### BASE-1 — Ready\n**Status:** COMPLETE\n');
  put('docs/features/TASK-1/feature.json', { code: 'TASK-1', status: 'PLANNED', title: 'One task', depends_on: ['BASE-1'] });
  put('docs/features/TASK-1/plan.md', '# Review this plan');
  put('docs/features/TASK-1/blueprint.md', '# First blueprint');
  const git = (...args) => execFileSync('git', args, { cwd: root });
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('commit', '-qm', 'Test planning sources');
  return () => put('docs/features/TASK-1/blueprint.md', '# Different blueprint');
}

async function project(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'test_compose_single_')));
  const prior = getWorkspaceId(), token = getSensitiveToken(), original = globalThis.fetch;
  const sent = [];
  let server, release;
  t.onTestFinished(() => {
    cleanup();
    for (const body of sent) forgetStart(body.request);
    globalThis.fetch = original;
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    setSensitiveToken(token);
    setWorkspaceId(prior);
    server?.close();
    release?.();
    rmSync(root, { recursive: true, force: true });
  });
  const change = sample(root);
  const app = express();
  app.use(express.json());
  app.post('/api/build/start', (req, res, next) => {
    if (req.body.featureCode !== 'TASK-1' || !['feature', 'bug', 'gsd'].includes(req.body.mode)) return res.sendStatus(400);
    sent.push(req.body);
    next();
  });
  attachBuildRoutes(app, { getTargetRoot: () => root, getDataDir: () => join(root, '.compose/data') });
  attachBuildWorkReadRoutes(app, { getProject: () => root });
  release = claimBuildStart(root, 'TASK-1', 'feature');
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  globalThis.fetch = (url, options) => original(new URL(url, origin).href, options);
  vi.stubEnv('COMPOSE_API_TOKEN', 'test-only');
  setSensitiveToken('test-only');
  setWorkspaceId('test-single');
  return { root, sent, change };
}

// Switch the active workspace after the real response body has arrived.
// Each check must stop before the next read, the review, or the submission.
for (const stage of ['all-check', 'work-start', 'confirm']) {
  it('cancels Build all on a project change after ' + stage, async t => {
    await project(t);
    const send = globalThis.fetch;
    const paths = [];
    globalThis.fetch = async (url, options) => {
      const path = String(url).split('?')[0];
      if (path !== '/api/build/state') paths.push(path); // the page may ask at any time whether a build runs: a read, no step of a start
      const response = await send(url, options);
      if (path === '/api/build/' + stage) {
        const read = response.json.bind(response);
        response.json = async () => {
          const body = await read();
          setWorkspaceId('test-other');
          return body;
        };
      }
      return response;
    };
    render(<DialogProvider><BuildAllGsdControl /></DialogProvider>);
    fireEvent.click(screen.getByTestId('build-all-gsd-trigger'));
    fireEvent.click(screen.getByTestId('build-all-submit'));
    if (stage === 'confirm') {
      const yes = await screen.findByTestId('dialog-confirm');
      setWorkspaceId('test-other');
      fireEvent.click(yes);
    }
    await screen.findByText('The project changed. Review Build all again in the current project.');
    expect(screen.queryByTestId('batch-review')).toBeNull();
    expect(paths).toEqual(stage === 'all-check' ? ['/api/build/all-check'] :
      ['/api/build/all-check', '/api/build/work-start']);
  });
}

it('a slow missing lookup cannot replace a newer completed batch receipt', async t => {
  const { root } = await project(t);
  const request = noteStart({ mode: 'all' });
  const workspace = getWorkspaceId();
  const row = { request, workspace, mode: 'all' };
  const view = renderHook(useStartReceipts);
  const send = globalThis.fetch;
  const readings = [];
  // Hold the first real response until the new receipt has been read.
  globalThis.fetch = async (url, options) => {
    const response = await send(url, options);
    // The page also asks whether a build runs. Only the answers about this start are looked at here.
    if (!String(url).startsWith('/api/build/start-status?')) return response;
    readings.push((await response.clone().json()).state);
    if (readings.length === 1) {
      recordBuildStart(root, workspace, request, { mode: 'all', features: ['TASK-1'] })
        .end({ state: 'ended', outcome: 'complete', built: ['TASK-1'], skipped: [], failed: [], busy: [] });
      await look(row);
    }
    return response;
  };
  try {
    await act(() => look(row));
    expect(readings).toEqual(['unknown', 'ended']);
    expect(view.result.current.rows.find(r => r.request === request)).toMatchObject({
      state: 'ended', receipt: { outcome: 'complete', built: ['TASK-1'] },
    });
    expect(view.result.current.held({ mode: 'all' })).toBe(false);
  } finally {
    view.unmount();
    forgetStart(request);
  }
});

it('shows which disputed links still count, then refuses a changed desktop start', async t => {
  const { root, change, sent } = await project(t);
  const data = projectRoadmap(capture(root).data);
  const index = { byId: new Map(data.features.map(row => [row.id, row])) };
  const row = index.byId.get('TASK-1');
  expect(row.depends_on).toEqual([]);
  const detail = render(<LinkReview row={row} index={index} />);
  expect(detail.container.textContent).toMatch(/BASE-1.*checked at start/i);
  detail.unmount();
  render(<StartBuildPopover item={{ id: 'test-1', featureCode: row.id }} />);
  fireEvent.click(screen.getByTestId('start-build-submit'));
  const yes = screen.getByRole('button', { name: 'Confirm start' });
  expect(yes.disabled).toBe(true);
  fireEvent.click(yes);
  await screen.findByText('Depends on BASE-1');
  expect(sent).toHaveLength(0);
  change();
  fireEvent.click(yes);
  expect((await screen.findByRole('alert')).textContent).toMatch(/changed.*review/i);
  expect(sent).toHaveLength(1);
  expect(sent[0].sourceRevision).toMatch(/^[0-9a-f]{64}$/);
});

function Phone() {
  const active = useActiveBuild();
  return <BuildsTab {...active} />;
}

it('carries the bug fix confirmation through the phone sheet and active build hook', async t => {
  const { change, sent } = await project(t);
  vi.stubGlobal('WebSocket', undefined);
  render(<Phone />);
  fireEvent.click(await screen.findByTestId('mobile-build-start'));
  fireEvent.change(screen.getByTestId('mobile-build-feature-input'), { target: { value: 'TASK-1' } });
  fireEvent.click(screen.getByTestId('mobile-build-mode-bug'));
  fireEvent.click(screen.getByTestId('mobile-build-submit'));
  await screen.findByText('Depends on BASE-1');
  change();
  fireEvent.click(screen.getByRole('button', { name: 'Confirm start' }));
  await waitFor(() => expect(screen.getByTestId('mobile-toast').textContent).toMatch(/changed.*review/i));
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ mode: 'bug', sourceRevision: expect.stringMatching(/^[0-9a-f]{64}$/) });
});

it('carries the GSD confirmation through the shared dialog', async t => {
  const { change, sent } = await project(t);
  render(<DialogProvider><BuildAllGsdControl /></DialogProvider>);
  fireEvent.click(screen.getByTestId('build-all-gsd-trigger'));
  fireEvent.change(screen.getByTestId('build-gsd-feature-input'), { target: { value: 'TASK-1' } });
  fireEvent.click(screen.getByTestId('build-gsd-submit'));
  await screen.findByText('Depends on BASE-1');
  change();
  fireEvent.click(screen.getByTestId('dialog-confirm'));
  await waitFor(() => expect(screen.getByTestId('build-all-gsd-error').textContent).toMatch(/changed.*review/i));
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ mode: 'gsd', sourceRevision: expect.stringMatching(/^[0-9a-f]{64}$/) });
});
