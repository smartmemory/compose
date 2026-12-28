import React from 'react';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { once } from 'node:events';
import express from 'express';
import { expect, it, afterEach } from 'vitest';
import { cleanup, render, screen, fireEvent, within } from '@testing-library/react';
import TimeEvidence from '../../src/components/cockpit/process/TimeEvidence.jsx';
import FlowDag from '../../src/components/cockpit/process/FlowDag.jsx';

afterEach(cleanup);

it('explains excluded and included time from the real Process route without retaining a mismatched reading', async () => {
  const base = join(process.cwd(), 'test/fixtures/process');
  const { attachProcessRoutes } = createRequire(join(process.cwd(),'package.json'))('./server/process-routes.js');
  const app = express();
  attachProcessRoutes(app, { projectRoot: () => base, warn: () => {}, sources: {
    statusDir: join(base,'out'), queuesDir: join(base,'queues'), extra:[], historyFile:join(base,'kpi-history.jsonl'),
  } });
  const server = app.listen(0,'127.0.0.1');
  const original = globalThis.fetch;
  try {
    await once(server,'listening');
    const origin = 'http://127.0.0.1:' + server.address().port;
    globalThis.fetch = (url,options) => original(new URL(url,origin).href,options);
    const {main} = (await (await fetch('/api/process')).json()).sources.stamps.value.lanes;
    const view = render(<TimeEvidence lane="main" reading={main} />);
    await screen.findByText('FX-UE-BAD-STAMP');
    expect(screen.getByText(/Authoring · Unreadable time/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Time evidence filter'), {target:{value:'known'}});
    await screen.findByText('FX-FULL');
    expect(screen.queryByText('FX-UE-BAD-STAMP')).toBeNull();
    const unit = screen.getByLabelText('Unit ID');
    fireEvent.change(unit,{target:{value:'fx-full'}});
    fireEvent.submit(unit.closest('form'));
    await screen.findByText(/1–1 of 1/);
    expect(screen.getByRole('listitem').textContent).toContain('Authoring 30 min');
    view.rerender(<TimeEvidence lane="main" reading={{...main,revision:'1'.repeat(64)}} />);
    expect(screen.queryByText('FX-FULL')).toBeNull();
    expect((await screen.findByRole('alert')).textContent).toContain('reading changed');
  } finally {
    globalThis.fetch=original;
    server.closeAllConnections();
    server.close();
  }
});

it('exposes the same derived, observed and unknown flow values in the diagram and its source rows', () => {
  const summary = { first_pass_clean:{ total:10, clean:7 }, flow:{fix_loop:0} };
  render(<FlowDag name="test" label="Test" summary={summary} />);
  const select = (name,key) => fireEvent.keyDown(screen.getByRole('button',{name}),{key});
  select(/^Needed fix · 3 · Derived$/,'Enter');
  expect(screen.getByRole('status').textContent).toContain('10 - 7');
  select(/Needed fix → Round-1 review · 0 · Recorded/,' ');
  expect(screen.getByRole('status').textContent).toContain('0 units went back');
  select(/Gate passed → Landed .*Unknown/,'Enter');
  expect(screen.getByRole('status').textContent).toContain('Not reported');
  fireEvent.click(screen.getByText('View flow as rows and check sources'));
  const table = within(screen.getByRole('table',{name:'Flow sources'}));
  expect(table.getAllByRole('row')).toHaveLength(16);
  expect(table.getByText('Needed fix → Round-1 review').closest('tr').textContent).toContain('0Recorded');
  expect(table.getByText('Needed fix').closest('tr').textContent).toContain('3Derived');
  expect(table.getByText('Gate passed → Landed / day').closest('tr').textContent).toContain('Not reportedUnknown');
});
