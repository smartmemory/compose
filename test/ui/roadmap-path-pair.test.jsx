/**
 * COMP-ROOM-ROADMAP, R05: two targets of one plan beside each other. What only the first needs, what both need (counted once)
 * and what only the second needs, in remaining steps or estimated effort. A missing estimate stays unknown.
 */
import React, { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ParallelPaths } from '../../src/components/roadmap/reader/ParallelPaths.jsx';
import { Target } from '../../src/components/roadmap/reader/Paths.jsx';
import { catalog, dependencyPlan } from '../../src/components/roadmap/reader/model.js';
import { parallelAddress } from '../../src/components/roadmap/reader/navigation.js';
import { useRoute } from '../../src/components/roadmap/reader/useReader.js';

const row = (id, minutes, depends_on = [], more = {}) => ({
  id, depends_on, title: 'Build ' + id, parent: 'one', status: 'PLANNED',
  ...(minutes == null ? {} : { planningFactors: { version: 1, remainingMinutes: minutes } }), ...more,
});
// WEB needs LOGIN and one of two equal branches. APP needs LOGIN too. OLD is finished, its own input no longer counts.
const ROWS = [
  row('CORE', 60), row('OLD', null, [], { status: 'COMPLETE' }), row('LOGIN', 30, ['CORE', 'OLD']),
  row('PAGE', 20, ['LOGIN']), row('FORM', 90, ['LOGIN']), row('WEB', 10, ['PAGE', 'FORM']),
  row('PUSH', 15, ['LOGIN']), row('APP', 5, ['PUSH']),
  row('GUESS', null, ['CORE']), row('LOST', 5, ['NOWHERE']),
  row('SUITE', 5), row('SUITE-1', 40, ['CORE'], { itemParent: 'SUITE' }),
];
const data = { workspace: 'ws', project: 'demo', blocks: [{ id: 'one', title: 'App' }] };
let route;
function View({ start = {}, rows = ROWS }) {
  const [state, set] = useState({ ...parallelAddress(), ...start });
  route = state;
  const [index] = useState(() => catalog(rows));
  return <ParallelPaths {...{ index, data, route }} go={(changes) => set((old) => ({ ...old, ...changes }))} />;
}
beforeEach(() => vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('comparing reads nothing more'); })));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const button = (name) => screen.getByRole('button', { name });
const panel = () => screen.getByRole('region', { name: 'Compare two targets' });
const pick = (name, value) => fireEvent.change(within(panel()).getByLabelText(name), { target: { value } });
const set = (name) => within(within(panel()).getByRole('group', { name })).queryAllByRole('button').map((b) => b.dataset.item).filter(Boolean);
const end = (name) => within(panel()).getByRole('group', { name: 'Path to ' + name }).textContent;
const PAIR = { panel: 'pair', left: 'WEB', right: 'APP' };

describe('two targets beside each other', () => {
  it('is opened on the page and shows left only, shared once and right only', () => {
    render(<View start={{ target: 'WEB' }} />);
    fireEvent.click(button('Compare two targets'));
    expect(within(panel()).getByLabelText('First target').value).toBe('WEB');
    pick('Second target', 'APP');
    expect(set('Only WEB')).toEqual(['PAGE', 'FORM', 'WEB']);
    expect(set('Shared, counted once')).toEqual(['CORE', 'LOGIN']);
    expect(set('Only APP')).toEqual(['PUSH', 'APP']);
    expect(panel().textContent).toContain('7 different items remain');
    expect(panel().textContent).toContain('1 finished prerequisite not counted');
    expect(fetch).not.toHaveBeenCalled();
  });
  it('switches between steps and effort, and says when branches tie', () => {
    render(<View start={PAIR} />);
    expect(end('WEB')).toContain('4 steps');
    expect(end('WEB')).toContain('Several longest paths of the same length');
    expect(end('APP')).toContain('4 steps');
    expect(end('APP')).not.toContain('Several longest');
    fireEvent.click(within(panel()).getByRole('button', { name: 'Estimated effort' }));
    expect(route.measure).toBe('effort');
    expect(end('WEB')).toContain('190 min'); // 60 + 30 + 90 + 10, the parallel 20 does not add up
    expect(end('WEB')).not.toContain('Several longest');
    expect(end('APP')).toContain('110 min');
  });
  it('A04-G3: shows the time for all work one after another beside the longest path, shared work once', () => {
    render(<View start={{ ...PAIR, measure: 'effort' }} />);
    expect(end('WEB')).toMatch(/190 min\s*Longest path by recorded estimates.*210 min\s*All work, one after another/); // 190 + the parallel 20
    expect(panel().textContent).toContain('Both targets, one after another: 230 min'); // CORE and LOGIN once
  });
  it('the page of one target gives both numbers under the same names', () => {
    const index = catalog(ROWS);
    render(<Target {...{ index, target: index.byId.get('WEB'), graph: dependencyPlan(index, 'WEB'), route: { measure: 'effort' }, go: () => {} }} />);
    expect(document.querySelector('.rr-metrics').textContent).toMatch(/Longest path by recorded estimates\s*190 min.*All work, one after another\s*210 min/);
  });
  it('a piece with no estimate, or one that cannot be read, makes the sum "at least"', () => {
    render(<View start={{ ...PAIR, left: 'LOST', right: 'GUESS', measure: 'effort' }} />);
    expect(end('GUESS')).toMatch(/At least 60 min\s*All work, one after another · 1 estimate missing/);
    expect(end('LOST')).toMatch(/At least 5 min\s*All work, one after another · 1 item could not be counted/);
    expect(panel().textContent).toContain('Both targets, one after another: At least 65 min');
  });
  it('never fills a missing estimate, names it, and keeps the steps', () => {
    render(<View start={{ ...PAIR, right: 'GUESS', measure: 'effort' }} />);
    expect(end('GUESS')).toContain('Unknown');
    expect(end('GUESS')).toContain('1 estimate missing');
    expect(end('GUESS')).toMatch(/Unknown\s*1 estimate missing/);
    expect(within(within(panel()).getByRole('group', { name: 'Only GUESS' })).getByText(/No estimate/)).toBeTruthy();
    fireEvent.click(within(panel()).getByRole('button', { name: 'Remaining steps' }));
    expect(end('GUESS')).toContain('2 steps');
  });
  it('gives no length when a prerequisite is not in the plan', () => {
    render(<View start={{ ...PAIR, right: 'LOST' }} />);
    expect(end('LOST')).toContain('Unknown');
    expect(end('LOST')).toContain('1 prerequisite is not in this plan');
    expect(end('LOST')).toContain('NOWHERE');
  });
  it('compares a whole family without counting the parent link as a dependency', () => {
    render(<View start={{ ...PAIR, right: 'SUITE' }} />);
    expect(set('Only SUITE')).toEqual(['SUITE']);
    fireEvent.click(within(panel()).getByLabelText('Include the items under each target'));
    expect(set('Only SUITE')).toEqual(['SUITE', 'SUITE-1']);
    expect(set('Shared, counted once')).toEqual(['CORE']);
    expect(end('SUITE')).toContain('2 steps');
  });
  it('refuses the same target twice and a name that is not in the plan', () => {
    render(<View start={PAIR} />);
    pick('Second target', 'WEB');
    expect(screen.getByRole('alert').textContent).toMatch(/two different targets/);
    expect(set('Only APP')).toEqual(['PUSH', 'APP']);
    pick('Second target', 'NOPE');
    expect(screen.getByRole('alert').textContent).toMatch(/not in this plan/);
  });
  it('shows the first six of a long list and the rest on demand', () => {
    const many = Array.from({ length: 9 }, (_, i) => row('N' + i, 1));
    render(<View rows={[...many, row('BIG', 1, many.map((r) => r.id)), row('SMALL', 1)]} start={{ panel: 'pair', left: 'BIG', right: 'SMALL' }} />);
    expect(set('Only BIG')).toHaveLength(6);
    fireEvent.click(button('Show 4 more'));
    expect(set('Only BIG')).toHaveLength(10);
  });
  it('keeps both targets while one item is looked at and closes without losing them', () => {
    render(<View start={PAIR} />);
    fireEvent.click(within(panel()).getAllByRole('button').find((b) => b.dataset.item === 'LOGIN'));
    expect(screen.getByRole('region', { name: 'Selected step' }).textContent).toContain('LOGIN');
    expect([route.item, route.left, route.right]).toEqual(['LOGIN', 'WEB', 'APP']);
    expect(set('Shared, counted once')).toEqual(['CORE', 'LOGIN']);
    fireEvent.click(button('Close comparison'));
    fireEvent.click(button('Compare two targets'));
    expect(set('Only APP')).toEqual(['PUSH', 'APP']);
  });
  it('is kept in the page address, so a reload and the way back show the same pair', () => {
    function Address() {
      const root = React.useRef(null);
      const [state, go] = useRoute('ws', root);
      return <div ref={root}><output>{[state.panel, state.left, state.right, state.family].join()}</output>
        <button onClick={() => go({ ...PAIR, family: 'yes' })}>set</button></div>;
    }
    const view = render(<Address />);
    fireEvent.click(button('set'));
    view.unmount();
    render(<Address />);
    expect(screen.getByText('pair,WEB,APP,yes')).toBeTruthy();
    history.replaceState(null, '', '/');
  });
});
