import React from 'react';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { once } from 'node:events';
import express from 'express';
import { expect, it } from 'vitest';
import { cleanup, render, screen, fireEvent } from '@testing-library/react';
import LaneComparison from '../../src/components/cockpit/process/LaneComparison.jsx';

it('matches dates, opens the same lane observations and clears results if either side is invalid', async () => {
  const base = join(process.cwd(), 'test/fixtures/process');
  const { attachProcessRoutes } = createRequire(join(process.cwd(),'package.json'))('./server/process-routes.js');
  const app = express();
  attachProcessRoutes(app,{projectRoot:()=>base, warn:()=>{}, sources:{
    statusDir:join(base,'out'), queuesDir:join(base,'queues'), extra:[], historyFile:join(base,'kpi-history.jsonl'),
  }});
  const server = app.listen(0,'127.0.0.1');
  const original = globalThis.fetch;
  try {
    await once(server,'listening');
    const origin = 'http://127.0.0.1:' + server.address().port;
    globalThis.fetch = (url,options) => original(new URL(url,origin).href,options);
    const { stamps } = (await (await fetch('/api/process')).json()).sources;
    const props = {stamps,order:['main','hub'],selected:'main'};
    const view = render(<LaneComparison {...props}/>);
    fireEvent.click(screen.getByRole('button',{name:'Compare lanes'}));
    const set = (name,value) => fireEvent.change(screen.getByLabelText(name),{target:{value}});
    set('From','2026-10-30');
    set('Through','2026-10-30');
    fireEvent.click(await screen.findByText('Inspect hub'));
    await screen.findByText('FX-LIST-1');
    expect(screen.getByRole('group',{name:'Right at the first review'})).toBeTruthy();
    expect(screen.getAllByText(/^First review: /).length).toBeGreaterThan(0);
    set('From','2026-10-31');
    expect(screen.queryByText('FX-LIST-1')).toBeNull();
    expect(screen.getByRole('alert').textContent).toMatch(/valid date/);
    set('Through','2026-10-31');
    expect((await screen.findAllByText(/0 of 0 included/)).length).toBe(2);
    set('Lane A','hub');
    expect(screen.getByRole('alert').textContent).toMatch(/different/);
    set('Lane A','main');
    const lanes = stamps.value.lanes;
    view.rerender(<LaneComparison {...props} stamps={{value:{lanes:{...lanes,hub:{...lanes.hub,revision:'a'.repeat(64)}}}}}/>);
    expect((await screen.findByRole('alert')).textContent).toMatch(/changed/);
    expect(screen.queryByText('Inspect main')).toBeNull();
  } finally {
    cleanup();
    globalThis.fetch = original;
    server.closeAllConnections();
    server.close();
  }
});
