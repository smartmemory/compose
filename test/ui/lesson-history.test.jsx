import React from 'react';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { mkdtempSync,rmSync,realpathSync } from 'node:fs';
import { join } from 'node:path';
import { once } from 'node:events';
import express from 'express';
import { expect, it, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, within, waitFor } from '@testing-library/react';
import { WorkspaceLessons } from '../../src/components/cockpit/process/LessonHistory.jsx';
import { setWorkspaceId } from '../../src/lib/wsFetch.js';

it('inspects a real offer and its sources, filters later runs and clears mismatched history', async () => {
  const parent = realpathSync(mkdtempSync(join(tmpdir(),'test_lesson_ui_')));
  const original = globalThis.fetch;
  let server;
  try {
    const ids = JSON.parse(execFileSync(process.execPath,['test/ui/lesson-runs.mjs',parent],{encoding:'utf8'}));
    vi.stubEnv('STRATUM_STATE_ROOT',join(parent,'flows'));
    vi.stubEnv('STRATUM_GUARDS_DIR',join(parent,'guards'));
    const { attachLessonEvidence } = createRequire(join(process.cwd(),'package.json'))('./server/lesson-evidence.js');
    const app = express();
    app.use((req,res,next) => {req.workspace={root:join(parent,'test-history'),id:'test-history'};next();});
    attachLessonEvidence(app);
    server = app.listen(0,'127.0.0.1');
    await once(server,'listening');
    const origin = 'http://127.0.0.1:'+server.address().port;
    globalThis.fetch = (url,options) => original(new URL(url,origin).href,options);
    setWorkspaceId('test-history');
    render(<WorkspaceLessons name="Example" id="test-history"/>);
    fireEvent.click(screen.getByText('Load lesson history'));
    fireEvent.click(await screen.findByText(/Active receipt/,{}, {timeout:10000}));
    fireEvent.click(screen.getByText('Source observations'));
    expect(screen.getByText(ids.source)).toBeTruthy();
    expect(screen.getByText(ids.success)).toBeTruthy();
    expect(screen.getByText(ids.failure)).toBeTruthy();
    expect(screen.getByText(ids.pending)).toBeTruthy();
    const compare = screen.getByText('Compare runs');
    fireEvent.click(compare);
    const pair = within(screen.getByRole('group',{ name:'Compare outcomes for plan' }));
    expect(pair.getByText(ids.success)).toBeTruthy();
    expect(pair.getByText(ids.failure)).toBeTruthy();
    expect(pair.queryByText(ids.pending)).toBeNull();
    expect(pair.getByText(/1 unknown/)).toBeTruthy();
    fireEvent.click(pair.getByText('Back to results'));
    expect(document.activeElement).toBe(compare);
    fireEvent.click(screen.getByText('Failure recurred · 1'));
    expect(screen.queryByText(ids.success)).toBeNull();
    expect(screen.getByText(ids.failure)).toBeTruthy();
    setWorkspaceId('other');
    fireEvent.click(screen.getByText('Refresh history'));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByText(ids.failure)).toBeNull();
  } finally {
    cleanup();
    setWorkspaceId(null);
    vi.unstubAllEnvs();
    globalThis.fetch = original;
    server?.closeAllConnections();
    server?.close();
    rmSync(parent,{recursive:true,force:true});
  }
},20000);

const requireLocal = createRequire(join(process.cwd(),'package.json'));
const ui = requireLocal('./lib/stratum-ui-link.js').resolveStratumUiDir();
it.skipIf(!ui)('reads only the requested attempt and never substitutes another step from the run', async () => {
  const { default: LessonRun } = await import('../../src/components/cockpit/process/LessonRun.jsx');
  const parent = realpathSync(mkdtempSync(join(tmpdir(),'test_lesson_ui_')));
  const original = globalThis.fetch;
  const seen = [];
  let server;
  try {
    const ids = JSON.parse(execFileSync(process.execPath,['test/ui/lesson-runs.mjs',parent],{encoding:'utf8'}));
    const app = express();
    app.use((req,res,next) => { seen.push([req.method,req.path]); next(); });
    const { attachStratumUiRoutes } = requireLocal('./server/stratum-ui-routes.js');
    await attachStratumUiRoutes(app,{uiDir:ui,env:{STRATUM_STATE_ROOT:join(parent,'flows')}});
    server = app.listen(0,'127.0.0.1');
    await once(server,'listening');
    const origin = 'http://127.0.0.1:'+server.address().port;
    globalThis.fetch = (url,options) => original(new URL(url,origin).href,options);
    for (const [runId,stepId,expected] of [
      [ids.success, 'plan', 'Step status · succeeded'],
      [ids.failure, 'plan', 'Step status · failed'],
      [ids.success, 'different', 'This step is missing from the recorded run.'],
      ['missing', 'plan', 'This run is unavailable in Stratum. Close and reopen to retry.'],
    ]) {
      const detail = render(<LessonRun runId={runId} stepId={stepId}/>);
      expect(seen).toEqual([]);
      fireEvent.click(screen.getByText('Inspect run'));
      expect(await screen.findByText(expected)).toBeTruthy();
      if (runId === ids.failure) {
        expect(screen.getByText('Full failure record')).toBeTruthy();
        expect(screen.getByText(/^Invalid enum value/)).toBeTruthy();
      }
      expect(seen.splice(0)).toEqual([['GET','/api/stratum-ui/runs/'+runId]]);
      detail.unmount();
    }
    if (__STRATUM_UI__) {
      const { default: StratumView } = await import('../../src/components/cockpit/StratumView.jsx');
      const view = render(<StratumView/>);
      fireEvent.click(await screen.findByRole('tab', {name:'failed'}));
      const search = screen.getByLabelText('search runs');
      fireEvent.change(search, {target:{value:ids.failure}});
      const row = () => view.container.querySelector('[data-run-id="' + ids.failure + '"]');
      await waitFor(() => expect(row()).toBeTruthy());
      fireEvent.click(row());
      fireEvent.click(await screen.findByRole('button', {name:/← runs/}));
      expect(screen.getByLabelText('search runs').value).toBe(ids.failure);
      expect(screen.getByRole('tab', {name:'failed'}).getAttribute('aria-selected')).toBe('true');
    }
  } finally {
    cleanup();
    globalThis.fetch = original;
    server?.closeAllConnections();
    server?.close();
    rmSync(parent,{recursive:true,force:true});
  }
},20000);

it('compares dated results within a single step and revision without treating missing or simultaneous results as change', async () => {
  const { outcomeWindows } = await import('../../src/components/cockpit/process/OutcomeTrend.jsx');
  const row = (day, outcome, stepId='build', revisionId='r1') => ({
    revisionId, stepId, outcome, at:'2026-12-0'+day+'T10:00:00Z', runId:stepId+day,
  });
  const [build,verify,other] = outcomeWindows([
    row(4,'held'),row(1,'not-holding'),row(2,'held'),row(3,'unknown'),
    row(1,'not-holding','verify'),row(1,'held','verify'),row(4,'held','build','r2'),
  ]);
  expect(build.delta).toBe(100);
  expect(build.middle).toBe(1);
  expect(build.excluded).toBe(1);
  expect(build.left[0].runId).toBe('build1');
  expect(build.right[0].runId).toBe('build4');
  expect(verify.delta).toBeUndefined();
  expect(other.delta).toBeUndefined();
});

it('A12 E-8: two results against two are too few to say a difference; five against five are enough', async () => {
  const { default: OutcomeTrend } = await import('../../src/components/cockpit/process/OutcomeTrend.jsx');
  const rows = (each) => Array.from({ length: each * 2 }, (_, i) => ({
    revisionId: 'r1', stepId: 'build', runId: 'run' + i, at: new Date(Date.UTC(2026, 11, 1 + i)).toISOString(),
    outcome: i % 2 && i < each ? 'not-holding' : 'held',
  }));
  render(<OutcomeTrend rows={rows(2)}/>);
  screen.getByText('Step success over time').closest('details').open = true;
  expect(await screen.findByText(/Too few to compare. Each side needs at least 5 runs/)).toBeTruthy();
  expect(screen.queryByText(/percentage points/)).toBeNull();
  cleanup();
  render(<OutcomeTrend rows={rows(5)}/>);
  screen.getByText('Step success over time').closest('details').open = true;
  expect(await screen.findByText(/[+]40 percentage points/)).toBeTruthy();
  cleanup();
});
