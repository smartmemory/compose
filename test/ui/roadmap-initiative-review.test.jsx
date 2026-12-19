import React from 'react';
import { afterEach, it, expect } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { Combination } from '../../src/components/roadmap/reader/CombinedRoadmap.jsx';
import { initiativeScope } from '../../src/components/roadmap/reader/initiativeScope.js';

const root = 'test-held';
const revision = 'a'.repeat(32);
const origin = '?view=first&tab=plan&initiative=all&ipRevision=' + revision + '&ipView=graph';
const storage = 'compose.portfolio.held.v1.' + JSON.stringify([root, origin]);
afterEach(() => { cleanup(); sessionStorage.removeItem(storage); });

function family() {
  const ids = ['A','B','C','D','E','F','G'];
  const entries = Object.fromEntries(ids.map(id => [id, { kind: 'open', rooted: true, match: { workspace: root, id } }]));
  entries.B.rooted = false;
  entries.C.kind = 'running';
  entries.D = { reason: 'missing' };
  entries.E.waits = ['X'];
  entries.F.block = 'Awaiting decision';
  const rows = ids.map(id => ({ id, status: 'PLANNED', title: 'Private ' + id, depends_on: [] }));
  rows[6].planningFactors = { release: 'hold' };
  const trees = [
    { key: 'first', members: ids, targets: [{ key: 'one', scope: ['A','B'] }] },
    { key: 'other', members: ['A'], targets: [] },
  ];
  return {
    root, revision: 'x', issues: [],
    workspaces: [{ id: root, children: [], links: [], rows, rollup: { total: ids.length } }],
    initiative: { entries, revision, observedAt: new Date().toISOString(), trees, complete: true },
  };
}

it('preserves exact scope and never widens a broken link', () => {
  const data = family();
  const read = suffix => initiativeScope(data, origin + suffix);
  expect(read('').rows).toHaveLength(7);
  expect(read('&target=one').rows).toHaveLength(2);
  expect(read('&step=A').rows).toHaveLength(1);
  expect(read('&target=gone').rows).toHaveLength(0);
  expect(read('&ipScope=target&target=one&step=C').rows).toHaveLength(0);
  expect([...read('').eligible]).toEqual([root + ' / A']);
  data.initiative.complete = false;
  expect(read('').eligible.size).toBe(0);
});

it('requires explicit picks and refuses to renew changed selections', () => {
  const view = data => <Combination family={data} route={{ fromInitiative: origin }} go={() => {}} />;
  const node = render(view(family()));
  const region = within(screen.getByRole('region', {name:'Held initiative'}));
  expect(region.getByText('Check source · 1')).toBeTruthy();
  expect(region.getByText('On hold or inactive · 5')).toBeTruthy();
  expect(region.getByText('Back to Dependencies').getAttribute('href')).toBe(origin);
  expect(sessionStorage.getItem(storage)).toBeNull();
  fireEvent.click(region.getByText('Add 1 to shortlist'));
  expect(JSON.parse(sessionStorage.getItem(storage)).picks).toEqual([root + ' / A']);
  expect(sessionStorage.getItem(storage)).not.toContain('Private');
  const next = family();
  next.initiative.entries.A = { reason: 'changed' };
  node.rerender(view(next));
  expect(screen.getByText('Use current readings').disabled).toBe(true);
  expect(screen.queryByRole('region', {name:'Owner readiness'})).toBeNull();
  fireEvent.click(screen.getByLabelText('Remove ' + root + ' / A'));
  expect(sessionStorage.getItem(storage)).toBeNull();
});
