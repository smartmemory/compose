import React from 'react';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { once } from 'node:events';
import express from 'express';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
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

it('compares only the same kind of work, and shows unknown for items without one (LEARNING-21)', async () => {
  const base = mkdtempSync(join(tmpdir(),'test_lane_kinds_'));
  mkdirSync(join(base,'queues'));
  const at = time => '2026-12-19T' + time + ':00Z';
  const unit = (work_kind, landed = '11:00', gate = '10:40') => ({ ...(work_kind && {work_kind}), ready_at:at('10:00'), dispatched_at:at('10:00'),
    author_done_at:at('10:30'), landed_at:at(landed), gates:[{started_at:at('10:30'),done_at:at(gate)}] });
  const save = (lane, units) => writeFileSync(join(base,'queues',lane+'-units.json'),JSON.stringify({units}));
  save('alpha',{'A-NEW':unit('author'), 'A-DOC':unit('doc','12:00','11:59'), 'A-OLD':unit(null)});
  save('beta',{'B-NEW':unit('author'), 'B-NEW-2':unit('author'), 'B-TRY':unit('spike'), 'B-OLD':unit(null), 'B-ODD':unit('chore')});
  save('gamma',{'C-DOC':unit('doc')});
  save('delta',{'D-OTHER':unit('other'), 'D-NEW':unit('author')});
  save('eps',{'E-OTHER':unit('other')});
  const { attachProcessRoutes } = createRequire(join(process.cwd(),'package.json'))('./server/process-routes.js');
  const app = express();
  attachProcessRoutes(app,{projectRoot:()=>base, warn:()=>{}, info:()=>{}, sources:{
    statusDir:base, queuesDir:join(base,'queues'), extra:[], historyFile:join(base,'none.jsonl'),
  }});
  const server = app.listen(0,'127.0.0.1');
  const original = globalThis.fetch;
  try {
    await once(server,'listening');
    const origin = 'http://127.0.0.1:' + server.address().port;
    globalThis.fetch = (url,options) => original(new URL(url,origin).href,options);
    const { stamps } = (await (await fetch('/api/process')).json()).sources;
    render(<LaneComparison stamps={stamps} order={['alpha','beta','gamma','delta','eps']} selected="alpha"/>);
    fireEvent.click(screen.getByRole('button',{name:'Compare lanes'}));
    const set = (name,value) => fireEvent.change(screen.getByLabelText(name),{target:{value}});
    set('From','2026-12-19');
    set('Through','2026-12-19');
    // The kind both lanes have is taken by itself. The document of one lane and the trial of the other are not in the figures.
    expect(await screen.findByText(/1 of 1 included/)).toBeTruthy();
    expect(screen.getByText(/2 of 2 included/)).toBeTruthy();
    const choice = screen.getByLabelText('Kind of work');
    expect(choice.value).toBe('author');
    expect([...choice.options].map(o => o.textContent)).toEqual(['New work','Unknown']);
    expect(screen.getByText('All work in range: New work 1 · Documents 1 · Unknown 1')).toBeTruthy();
    expect(screen.getByText('All work in range: New work 2 · Trial 1 · Unknown 2')).toBeTruthy();
    fireEvent.click(screen.getByText('Inspect beta'));
    expect(await screen.findByText('B-NEW-2')).toBeTruthy();
    expect(screen.queryByText('B-TRY')).toBeNull();
    // Items without a kind are a group of their own, never mixed with a known kind, and said to be no like for like.
    fireEvent.change(choice,{target:{value:'unknown'}});
    expect(await screen.findByText(/Nobody recorded the kind of these items/)).toBeTruthy();
    expect(screen.getByLabelText('Kind of work')).toBe(choice);
    fireEvent.click(screen.getByText('Inspect beta'));
    expect(await screen.findByText('B-ODD')).toBeTruthy();
    expect(screen.getAllByText('Kind of work: unknown').length).toBe(2);
    // No kind in common: the counts are shown and nothing is compared.
    set('Lane A','gamma');
    expect(await screen.findByText(/no work of the same kind/)).toBeTruthy();
    expect(screen.queryByText('Mean minutes per included observation')).toBeNull();
    expect(screen.queryByTestId('lane-measures')).toBeNull();
    // "Other" does not say what the work was, so it is no kind in common.
    set('Lane A','delta');
    set('Lane B','eps');
    expect(await screen.findByText('All work in range: Other work 1')).toBeTruthy();
    expect(screen.getByText(/no work of the same kind/)).toBeTruthy();
  } finally {
    cleanup();
    globalThis.fetch = original;
    server.closeAllConnections();
    server.close();
    rmSync(base,{recursive:true,force:true});
  }
});
