import React from 'react';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

// Loaded by Node itself: it reads its contracts from files.
const { compareHandoffs } = createRequire(join(process.cwd(),'package.json'))('./lib/work-handoff-comparison.js');
const state = vi.hoisted(() => ({ remote:false, fetch:null }));
vi.mock('../../src/contexts/WorkspaceContext.jsx', () => ({ useWorkspace: () => ({ workspace:{id:'shop'} }) }));
vi.mock('../../src/lib/wsUrl.js', async original => ({ ...await original(), isRemoteMode: () => state.remote }));
vi.mock('../../src/lib/wsFetch.js', () => ({ wsFetch: (...args) => state.fetch(...args), getWorkspaceId: () => 'shop' }));
const { default:HandoffComparison } = await import('../../src/components/cockpit/process/HandoffComparison.jsx');

const at = minute => new Date(Date.UTC(2026,11,21,9,minute)).toISOString();
const step = (work, op, minute, view) => ({
  command:{attempt:{assignment:'A',revision:1,attempt:work+'-secret-id'},change:{op,...(op === 'submit' && {result:{locator:'/private/result.md'}})}},
  receipt:{at:at(minute),actor:'editor'},
  view:{subject:{work},attempt:{assignment:'A',revision:1},title:'Check '+work,checkAt:null,deliveredAt:at(1),...view},
});
const histories = [
  [step('GOOD','offer',0,{state:'offered'}),step('GOOD','accept',4,{state:'accepted'}),step('GOOD','submit',9,{state:'submitted'})],
  [step('SILENT','offer',0,{state:'offered',checkAt:at(5),deliveredAt:null})],
];
let asked;
const answer = (body, status = 200) => ({ ok:status === 200, status, json:async () => body });
const reading = url => {
  const q = new URL(url,'http://x').searchParams;
  return {workspace:'shop',...compareHandoffs(histories,{from:q.get('from'),through:q.get('through'),now:at(59)})};
};
const show = () => {
  render(<HandoffComparison/>);
  fireEvent.click(screen.getByRole('button',{name:'Compare handoffs'}));
  for (const name of ['From','Through']) fireEvent.change(screen.getByLabelText(name),{target:{value:'2026-12-21'}});
};
beforeEach(() => { state.remote = false; asked = []; state.fetch = async (url,options) => { asked.push([url,options]); return answer(reading(url)); }; });
afterEach(cleanup);

describe('handoffs on time, late and recovered', () => {
  it('shows the three groups of one period with sample and missing values, and the receipts behind them', async () => {
    show();
    const good = within(await screen.findByRole('group',{name:'On time'}));
    expect(good.getByText('1 handoff')).toBeTruthy();
    expect(good.getByText('3 min over 1 item')).toBeTruthy();
    expect(good.getAllByText(/too few for a typical value, 5 needed/).length).toBe(1);
    expect(within(screen.getByRole('group',{name:'Late'})).getAllByText('unknown').length).toBe(3);
    expect(within(screen.getByRole('group',{name:'Recovered'})).getAllByText('no observation').length).toBe(3);
    fireEvent.click(screen.getByRole('button',{name:'Late 1'}));
    expect(screen.queryByText('Check GOOD')).toBeNull();
    expect(screen.getByText(/Missed while waiting for acceptance/).textContent).toMatch(/nothing recorded since/);
    fireEvent.click(screen.getByRole('button',{name:'All 2'}));
    const receipts = screen.getAllByRole('list',{name:'Receipts'}).map(l => l.textContent);
    expect(receipts.some(text => /Returned.*evidence on file/.test(text))).toBe(true);
    expect(document.body.textContent).not.toMatch(/secret-id|private|better|worse|winner|because/i);
    expect(asked.at(-1)[1].headers['X-Compose-Workspace-Id']).toBe('shop');
  });

  it('says when nothing was offered, when work control is off and when the read failed', async () => {
    show();
    for (const name of ['From','Through']) fireEvent.change(screen.getByLabelText(name),{target:{value:name === 'From' ? '2026-12-01' : '2026-12-02'}});
    expect(await screen.findByText('No handoff was offered in these dates.')).toBeTruthy();
    cleanup();
    state.fetch = async () => answer({configured:false,reason:'Work control is off in this project.'});
    show();
    expect(await screen.findByText(/work control is off/)).toBeTruthy();
    cleanup();
    state.fetch = async () => answer({},503);
    show();
    expect((await screen.findByRole('alert')).textContent).toMatch(/could not be read/);
    state.fetch = async url => answer({...reading(url),workspace:'other'});
    fireEvent.click(screen.getByRole('button',{name:'Retry'}));
    expect((await screen.findByRole('alert')).textContent).toMatch(/could not be read/);
  });

  it('is not there from a remote page', () => {
    state.remote = true;
    const {container} = render(<HandoffComparison/>);
    expect(container.textContent).toBe('');
  });
});
