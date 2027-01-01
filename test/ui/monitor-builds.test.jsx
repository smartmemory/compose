import React from 'react';
import { afterEach, it, expect } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { currentSelection, taskSelection } from '../../src/overview/HeldSteps.jsx';
import { buildNames, FindBuild, WorkspaceBuilds } from '../../src/overview/WorkspaceBuilds.jsx';

afterEach(cleanup);

const portfolio = {
  products: [{ id: 'ledger', name: 'Accounts' }, { id: 'movie', name: 'Film' }],
  projects: [{ id: 'video', name: 'Exports', product: 'movie' }, { id: 'reports', name: 'Statements', product: 'ledger' }],
};
const report = { code: 'R1', id: 'reports:R1', aliases: ['reports:R0'], title: 'Annual report', product: 'ledger', project: 'reports' };

it('uses the existing product directory and names a renamed feature without guessing which step built it', () => {
  const lookup = buildNames({ portfolio, features: [report] });
  for (const code of ['R1', 'reports:R1', 'R0', 'reports:R0']) {
    expect(lookup(code)).toBe('Accounts · Statements · Annual report');
  }
  for (const code of ['r1', 'R', 'Annual report', 'other:R1']) expect(lookup(code)).toBe('');
});

it('leaves an ambiguous code unresolved and labels a stale name', () => {
  const video = { code: 'R1', id: 'video:R1', title: 'Render a movie', product: 'movie', project: 'video' };
  const lookup = buildNames({ portfolio, features: [report, video], error: 'unreadable' });
  expect(lookup('R1')).toBe('Multiple roadmap matches');
  expect(lookup('video:R1')).toBe('Last known roadmap · Film · Exports · Render a movie');
  expect(buildNames(null)('R1')).toBe('');
});

it('does not turn missing or switched workspace details into a build search', () => {
  render(<><FindBuild show={() => {}} /><WorkspaceBuilds origin="old" workspaceId="next" /></>);
  expect(screen.getByRole('status').textContent).toContain('no longer available');
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.queryByRole('searchbox')).toBeNull();
});

it('keeps a live status update on one workflow attempt, without treating it as a visit from the held list', () => {
  const p = { id: 'report#csv', unit: 'R1', workflow: { run: 'report-run', step: 'csv', wave: 'report' },
    recorded: { run: 'report-run', step: 'csv', number: 2, at: '2026-11-10T09:11:00Z' } };
  const e = { id: 'report', kind: 'wave', pieces: [p] };
  const item = taskSelection({ p, e }, 'ledger');
  const read = (step, workspace = 'ledger') => currentSelection(item, { efforts: [{ ...e, pieces: [step] }] }, workspace);
  expect(item.heldKey).toBeUndefined();
  expect(read({ ...p, state: 'done' }).p.state).toBe('done');
  expect(read({ ...p, recorded: { ...p.recorded, number: 3 } })).not.toHaveProperty('p');
  expect(read(p, 'other')).not.toHaveProperty('p');
  expect(read({ ...p, workflow: { ...p.workflow, run: 'new' } })).not.toHaveProperty('p');
  expect(taskSelection({ e, p: { id: 'plain' } }, 'ledger')).not.toHaveProperty('taskKey');
});
