import React from 'react';
import { afterEach, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { waitingApprovals } from '../../src/components/cockpit/notify/notifyLogic.js';
import { stratumGateRows } from '../../src/components/cockpit/notify/gatePublishers.js';
import { ProjectApprovals, approvalFocus } from '../../src/overview/ProjectApprovals.jsx';
import { Approvals } from '../../src/overview/Approvals.jsx';

afterEach(cleanup);
const workspace = { id: 'test-books', root: '/test/books' };
function read(runs) {
  const { rows } = stratumGateRows(runs.map(([runId, round = 1, placement = 'here']) => ({
    runId, round, stepId: 'review', flowName: 'Sales', approvalProject: { placement, kind: 'folder' },
    waitingSince: '2026-12-31T14:30:00Z',
  })));
  return waitingApprovals({ rows: [...rows, { kind: 'review', key: 'review:test' }], workspace });
}
const list = read([['north'], ['south'], ['west'], ['other', 1, 'elsewhere'], ['unknown', 1, 'unverified']]);
const target = approvalFocus(workspace.id, list.rows[1]);
const review = (approvals, id = workspace.id) => <Approvals approvals={approvals} workspaceId={id} target={target} />;

it('distinguishes the same step across runs, keeping team or unassigned work out of Monitor shortcuts', () => {
  let selected;
  const view = place => <ProjectApprovals workspaceId={workspace.id} approvals={list}
    openApproval={id => { selected = id; }} place={place} />;
  const { rerender } = render(view());
  const monitor = screen.getByRole('region', { name: 'Project approvals' });
  expect(monitor.textContent).not.toMatch(/other|unknown|review:test/);
  expect(within(monitor).getByRole('button', { name: /north/ })).toBeTruthy();
  fireEvent.click(within(monitor).getByRole('button', { name: /south/ }));
  expect(selected).toBe(target);
  const more = monitor.querySelector('details');
  expect(more.open).toBe(false);
  const id = approvalFocus(workspace.id, list.rows[2]);
  rerender(view({ focus: id }));
  expect(more.open).toBe(true);
  fireEvent.click(within(more).getByRole('button', { name: /west/ }));
  expect(selected).toBe(id);
});

it('keeps a read in progress distinct from an absent selection and focuses the matching run once', () => {
  const { rerender } = render(review(null));
  expect(screen.getByRole('status').textContent).toContain('Reading approvals');
  rerender(review(list));
  const first = screen.getAllByRole('article')[0];
  expect(document.activeElement).toBe(first);
  expect(first.textContent).toContain('south');
  expect(first.textContent).not.toContain('north');
  const other = document.createElement('textarea');
  document.body.append(other);
  try {
    other.focus();
    rerender(review(read([['south'], ['north']])));
    expect(document.activeElement).toBe(other);
    expect(screen.getAllByRole('article')[0].dataset.selected).toBe('true');
    rerender(review(read([['north']])));
    expect(screen.queryByText(/exact match/)).toBeNull();
  } finally { other.remove(); }
});

it('never interrupts typing if the project reading arrives after the user has moved on', () => {
  const view = value => <><input aria-label="Comment" />{review(value)}</>;
  const { rerender } = render(view(null));
  const typing = screen.getByRole('textbox');
  typing.focus();
  rerender(view(list));
  expect(document.activeElement).toBe(typing);
});

it.each([
  ['new round', read([['south', 2]])],
  ['different project', list, 'different'],
  ['unverified run', read([['south', 1, 'unverified']])],
  ['changed evidence', { ...list, rows: [{ ...list.rows[1], textHash: 'changed' }] }],
  ['ambiguous match', { ...list, rows: [list.rows[1], { ...list.rows[1] }] }],
])('explains a missed selection (%s) without selecting a replacement', (_, approvals, project) => {
  const { rerender } = render(review(approvals, project));
  expect(screen.getByText(/exact match/)).toBeTruthy();
  rerender(review(list));
  expect(screen.getByText(/exact match/)).toBeTruthy();
  expect(document.querySelector('article[data-selected]')).toBeNull();
  expect(document.activeElement).toBe(document.body);
});

it('hides the shortcut when no project approval can be confirmed', () => {
  const { rerender } = render(<ProjectApprovals approvals={list} />);
  expect(screen.queryByRole('region')).toBeNull();
  rerender(<ProjectApprovals approvals={read([['other', 1, 'elsewhere']])} workspaceId={workspace.id} />);
  expect(screen.queryByRole('region')).toBeNull();
});

it('routes a duplicate to the whole inbox while leaving unique runs directly available', () => {
  let selected = 'not clicked';
  const approvals = { ...list, rows: [...list.rows, { ...list.rows[0], textHash: 'conflict' }] };
  render(<ProjectApprovals approvals={approvals} workspaceId={workspace.id} openApproval={id => { selected = id; }} />);
  expect(screen.queryByRole('button', { name: /north/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Check Decisions' }));
  expect(selected).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /south/ }));
  expect(selected).toBe(target);
});
