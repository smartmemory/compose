/**
 * COMP-ROOM-ROADMAP, R04: what would clear if one open decision were taken. The assumption lives in the page address only.
 * Every request of the page is recorded here: choosing, assuming and undoing send nothing but reads.
 */
import React, { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ParallelPaths } from '../../src/components/roadmap/reader/ParallelPaths.jsx';
import { catalog } from '../../src/components/roadmap/reader/model.js';
import { parallelAddress } from '../../src/components/roadmap/reader/navigation.js';
import { resetInitiativePaths } from '../../src/overview/useInitiativePaths.js';

const row = (code, minutes, depends_on = [], { release, ...more } = {}) => ({
  id: code, code, project: 'demo', depends_on, title: 'Build ' + code, parent: 'one', status: 'PLANNED',
  planningFactors: { version: 1, ...(minutes == null ? {} : { remainingMinutes: minutes }), ...(release && { release }) }, ...more,
});
// EXPORT waits for an approval. WEB needs it and a blocked item. APP needs it alone and has two equal branches.
const ROWS = () => [
  row('BASE', 20), row('EXPORT', 30, ['BASE']),
  row('LEGAL', 40, [], { status: 'BLOCKED' }), row('WEB', 10, ['EXPORT', 'LEGAL']),
  row('ONE', 15, ['EXPORT']), row('TWO', 15, ['EXPORT']), row('APP', 5, ['ONE', 'TWO']),
  row('GUESS', null, ['EXPORT']), row('LAUNCH', 25, [], { release: 'hold' }), row('PARTY', 5, ['LAUNCH', 'EXPORT']),
  row('ASIDE', 5), row('SHIPPED', 1, [], { status: 'COMPLETE' }),
];
const GATE = { id: 'run-1:design:1', itemId: 'i-1', status: 'pending', summary: 'Approve the export design' };
const STATE = {
  items: [{ id: 'i-1', featureCode: 'EXPORT' }, { id: 'i-2', lifecycle: { featureCode: 'SHIPPED' } }],
  gates: [GATE, { ...GATE, id: 'old', status: 'resolved', summary: 'Answered already' }, { ...GATE, id: 'ship', itemId: 'i-2', summary: 'For finished work' }],
};
const PATHS = { state: 'ready', entries: { BASE: { people: [
  { kind: 'decision', role: 'owner decision needed', text: 'Which file format', blocks: true },
  { kind: 'decision', role: 'owner decision needed', text: 'Settled question', blocks: false }] } } };
const OWNER = { gates: [{ id: 'owner:q1', status: 'pending', unit: 'WEB', summary: 'Which address does the site get?' },
  { id: 'owner:q2', status: 'pending', unit: null, summary: 'Lunch' }] };
let route, sent, answers;
beforeEach(() => {
  sent = [];
  answers = { '/api/vision/items': STATE, '/api/initiative-paths': PATHS, '/api/fleet/owner-gates': OWNER };
  resetInitiativePaths();
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    const { pathname } = new URL(String(url), 'http://localhost');
    sent.push((init.method ?? 'GET') + ' ' + pathname);
    const body = answers[pathname];
    return { ok: !!body, status: body ? 200 : 403, headers: new Headers(), json: async () => body ?? { error: 'no' } };
  }));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const data = { workspace: 'ws', project: 'demo', blocks: [{ id: 'one', title: 'App' }] };
let rows;
function View({ start = {}, edit = (r) => r }) {
  const [state, set] = useState({ ...parallelAddress(), ...start });
  const [index] = useState(() => { rows = edit(ROWS()); return catalog(rows); });
  route = state;
  return <ParallelPaths {...{ index, data, route }} workspace="ws" go={(changes) => set((old) => ({ ...old, ...changes }))} />;
}
const button = (name) => screen.getByRole('button', { name });
const panel = () => screen.getByRole('region', { name: 'If a decision were taken' });
const settledReads = () => vi.waitFor(() => expect(within(panel()).queryByText(/Reading open decisions/)).toBeNull());
const choices = () => [...within(panel()).getByLabelText('Open decision').options].map((o) => o.textContent).filter((t) => t !== 'Choose a decision');
const choose = (text) => {
  const field = within(panel()).getByLabelText('Open decision');
  fireEvent.change(field, { target: { value: [...field.options].find((o) => o.textContent.includes(text)).value } });
};
const target = (name) => within(panel()).getByRole('group', { name: 'Path to ' + name }).textContent;
const open = async (props) => {
  render(<View start={{ panel: 'decision' }} {...props} />);
  await settledReads();
};

describe('an open decision assumed clear', () => {
  it('offers the decisions that are recorded as open on open items, and nothing else', async () => {
    render(<View />);
    fireEvent.click(button('Try a decision'));
    await settledReads();
    expect(choices()).toEqual([
      'BASE · Owner decision needed: Which file format',
      'EXPORT · Approval: Approve the export design',
      'LAUNCH · Release hold',
      'WEB · Question to the owner: Which address does the site get?',
    ]);
    expect(panel().textContent).toContain('2 more open decisions name no open item of this plan');
  });
  it('compares every affected target before and after in steps and effort, and keeps ties and unknowns', async () => {
    await open();
    choose('Approve the export design');
    expect(target('APP')).toContain('4 steps');
    expect(target('APP')).toContain('70 min');
    expect(target('APP')).toContain('5 of 5 items wait for a decision or a hold'); // BASE has its own owner decision
    expect(within(panel()).queryByRole('group', { name: 'Path to ASIDE' })).toBeNull();
    fireEvent.click(button('Assume it is decided'));
    expect(target('APP')).toMatch(/4 steps → 4 steps/);
    expect(target('APP')).toMatch(/70 min → 70 min/);
    expect(target('APP')).toContain('Several longest paths of the same length');
    expect(target('GUESS')).toMatch(/Unknown → Unknown/);
    expect(target('GUESS')).toContain('1 estimate missing');
    expect(target('GUESS')).not.toMatch(/\D0 min/);
    expect(target('APP')).toMatch(/All work, one after another85 min → 85 min/); // ONE and TWO both, the longest path has one of them
    expect(target('GUESS')).toMatch(/All work, one after anotherAt least 50 min → At least 50 min1 estimate missing/);
    expect(panel().textContent).toContain('The decision itself stays open');
  });
  it('clears what only this decision held and leaves every other hold', async () => {
    answers['/api/initiative-paths'] = { state: 'ready', entries: {} };
    await open();
    choose('Approve the export design');
    expect(target('APP')).toContain('4 of 5 items wait');
    fireEvent.click(button('Assume it is decided'));
    expect(target('APP')).toContain('4 of 5 items wait → none');
    expect(target('APP')).toContain('Assumed clear');
    expect(target('WEB')).toContain('Still waits for');
    expect(target('WEB')).toContain('LEGAL · Recorded as blocked');
    expect(target('WEB')).toContain('WEB · Question to the owner');
    expect(target('PARTY')).toContain('LAUNCH · Release hold');
  });
  it('shortens the path only when the person says the item is nothing but the decision', async () => {
    await open();
    choose('Approve the export design');
    fireEvent.click(button('Assume it is decided'));
    fireEvent.click(within(panel()).getByLabelText('No work of its own is left in EXPORT after the decision'));
    expect(target('APP')).toMatch(/4 steps → 3 steps/); // BASE, one branch, APP
    expect(target('APP')).toMatch(/70 min → 40 min/);
  });
  it('does not offer that where another hold sits on the same item', async () => {
    await open();
    choose('Which address');
    fireEvent.click(button('Assume it is decided'));
    expect(within(panel()).queryByLabelText(/No work of its own/)).toBeNull();
    cleanup();
    answers['/api/fleet/owner-gates'] = { gates: [{ ...OWNER.gates[0], unit: 'EXPORT' }] };
    await open();
    choose('Approve the export design');
    fireEvent.click(button('Assume it is decided'));
    expect(within(panel()).queryByLabelText(/No work of its own/)).toBeNull();
    expect(target('APP')).toContain('EXPORT · Question to the owner');
  });
  it('undoes the assumption and has sent nothing but reads, with the plan untouched', async () => {
    await open();
    const before = JSON.stringify(rows);
    choose('Approve the export design');
    const original = target('APP');
    fireEvent.click(button('Assume it is decided'));
    fireEvent.click(within(panel()).getByLabelText(/No work of its own/));
    expect(target('APP')).not.toBe(original);
    fireEvent.click(button('Return to the recorded plan'));
    expect(target('APP')).toBe(original);
    expect([route.assumed, route.settled]).toEqual(['', '']);
    expect(JSON.stringify(rows)).toBe(before);
    expect([...new Set(sent)].sort()).toEqual(['GET /api/fleet/owner-gates', 'GET /api/initiative-paths', 'GET /api/vision/items']);
  });
  it('keeps the assumption while an item is looked at', async () => {
    await open();
    choose('Approve the export design');
    fireEvent.click(button('Assume it is decided'));
    const shown = target('APP');
    fireEvent.click(within(panel()).getAllByRole('button').find((b) => b.dataset.item === 'TWO'));
    expect(screen.getByRole('region', { name: 'Selected step' }).textContent).toContain('TWO');
    expect(target('APP')).toBe(shown);
  });
  it('takes one decision recorded for several items once, for all of them', async () => {
    const shared = { kind: 'decision', role: 'owner decision needed', text: 'Which sign-in', blocks: true, evidence: 'note 4' };
    answers['/api/initiative-paths'] = { state: 'ready', entries: Object.fromEntries(['ONE', 'TWO', 'SHIPPED'].map((code) => [code, { people: [shared] }])) };
    await open();
    expect(choices().filter((text) => text.includes('Which sign-in'))).toEqual(['ONE and 1 more item · Owner decision needed: Which sign-in']);
    choose('Which sign-in');
    fireEvent.click(button('Assume it is decided'));
    expect(target('APP')).not.toContain('Which sign-in');
    expect(target('APP')).toContain('Approve the export design');
  });
  it('says which source could not be read instead of showing no decision', async () => {
    delete answers['/api/vision/items'];
    delete answers['/api/fleet/owner-gates'];
    await open();
    expect(choices()).toHaveLength(2);
    expect(panel().textContent).toContain('Approvals and questions to the owner could not be read, so the list may be incomplete');
  });
  it('drops an assumption about a decision that is no longer open', async () => {
    await open({ start: { panel: 'decision', decision: 'approval:gone', assumed: 'yes' } });
    expect(panel().textContent).toContain('This decision is no longer open');
    expect(screen.queryByRole('group', { name: /Path to/ })).toBeNull();
  });
});
