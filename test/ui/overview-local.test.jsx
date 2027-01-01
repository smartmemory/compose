import React from 'react';
import { it, expect } from 'vitest';
import { render, fireEvent, within } from '@testing-library/react';
import { model } from '../../src/overview/model.js';
import { STALE_ROWS_REPAIR } from '../../lib/roadmap-stale.js';
import ProjectWork from '../../src/overview/ProjectWork.jsx';

it('keeps local decisions, filters real statuses and opens the workspace record', () => {
  const data = model('Example', {
    sources: { asks: { ok: false } },
    waiting: [{ title: 'Approve change' }],
    projectWork: { skipped: 0, items: [
      { id: 'ONE-1', title: 'First change', status: 'PLANNED' },
      { id: 'TWO-2', title: 'Second change', status: 'IN_PROGRESS' },
    ] },
  });
  const { container, unmount } = render(<ProjectWork page="home" workspaceId="example" data={data} />);
  try {
    const view = within(container);
    expect(view.getByText('Awaiting your decision (1)')).toBeTruthy();
    expect(view.getByText('example', { selector: '.reading-project bdi' })).toBeTruthy();
    fireEvent.click(view.getByText('In progress 1'));
    expect(view.queryByText('First change')).toBeNull();
    const url = new URL(view.getByText('Second change').closest('a').href);
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      view: 'tree', rmTools: 'records', rm: 'example', rm_item: 'TWO-2',
    });
    fireEvent.click(view.getByText('All 2'));
    expect(view.getByText('First change')).toBeTruthy();
  } finally {
    unmount();
  }
});

it('offers a working CLI starting point without browser write access', () => {
  const data = { projectWork: { items: [], skipped: 0 } };
  const { container, unmount, rerender } = render(<ProjectWork page="home" data={data} />);
  try {
    const view = within(container);
    const link = view.getByRole('link', { name: /Pair browser/ });
    expect(new URL(link.href).pathname).toBe('/m/pair');
    expect(new URL(link.href).searchParams.get('next')).toBe(window.location.pathname + window.location.search);
    expect(view.getByText('compose feature APP-1 "Set up the project"')).toBeTruthy();
    rerender(<ProjectWork page="home" data={data} shell={{ onCreateFeature: null, checkingBrowser: true }} />);
    expect(view.getByRole('status').textContent).toBe('Checking whether this is your own browser …');
    expect(view.queryByRole('link', { name: /Pair browser/ })).toBeNull();
    rerender(<ProjectWork page="home" data={data} shell={{ onCreateFeature: () => {} }} />);
    expect(view.getByRole('button', { name: 'New feature' })).toBeTruthy();
    expect(view.queryByText(/compose feature/)).toBeNull();
  } finally {
    unmount();
  }
});

it('A16 E-19: says which feature is doubled and the cure', () => {
  const { container, unmount } = render(<ProjectWork page="home" data={{ projectWork: { items: [{ id: 'ORCH-5', title: 'Five', status: 'PLANNED' }], skipped: 0, doubled: ['ORCH-5'] } }} />);
  try {
    const said = within(container).getByRole('alert').textContent;
    expect(said).toMatch(/^ORCH-5 stands more than once on the roadmap\./);
    expect(said).toMatch(/Keep one row in the roadmap file and delete the others/);
    expect(said).not.toMatch(/Could not read|Retry/);
  } finally {
    unmount();
  }
});

it('C9-G12-8: says which items differ between the roadmap file and the record, and the repair', () => {
  const said = (stale, rowIssues) => {
    const { container, unmount } = render(<ProjectWork page="home" data={{ projectWork: { items: [], skipped: 0, stale, rowIssues } }} />);
    try { return within(container).getByRole('alert').textContent; } finally { unmount(); }
  };
  const conflicting = said([], [{ code: 'AX-2', reason: 'conflict', statuses: ['BLOCKED', 'IN_PROGRESS'], record: 'IN_PROGRESS' }]);
  expect(conflicting).toMatch(/AX-2 has conflicting statuses.*blocked.*in progress.*kept/i);
  expect(conflicting).not.toContain(STALE_ROWS_REPAIR);
  const missing = said([], [{ code: 'AX-1', reason: 'missing', count: 0, expected: 1 }]);
  expect(missing).toContain('AX-1 has missing rows');
  expect(missing).toContain('compose roadmap check');
  expect(missing).not.toContain(STALE_ROWS_REPAIR);
  const heading = said([], [{ code: 'AX-2', reason: 'heading', row: 'PLANNED', record: 'IN_PROGRESS' }]);
  expect(heading).toContain('AX-2 says Not started in the heading and In progress in the record');
  expect(heading).not.toContain(STALE_ROWS_REPAIR);
  const unknown = said([], [{ code: 'AX-3', reason: 'invalid', row: 'SOON', record: 'PLANNED' }]);
  expect(unknown).toContain('AX-3 has an unknown status');
  expect(unknown).not.toContain(STALE_ROWS_REPAIR);
  const one = said([{ code: 'AX-1', row: 'PLANNED', record: 'IN_PROGRESS' }]);
  expect(one).toMatch(/^The roadmap file and the record of one item do not agree on the status\. AX-1: Not started in the file, In progress in the record\./);
  expect(one).toContain(STALE_ROWS_REPAIR);
  expect(one).not.toContain('roadmap check');
  const many = said(Array.from({ length: 30 }, (_, i) => ({ code: 'AX-' + (i + 1), row: 'PLANNED', record: 'PARKED' })));
  expect(many).toMatch(/^The roadmap file and the records of 30 items .* AX-5: .* All of them: compose roadmap check\./);
  expect(many).not.toContain('AX-6:');
});

it('C5-A16-E-21: names the entry that could not be read and says what helps', () => {
  const said = (projectWork) => {
    const { container, unmount } = render(<ProjectWork page="home" data={{ projectWork: { items: [], ...projectWork } }} />);
    try { return within(container).getAllByRole('alert').map((p) => p.textContent); } finally { unmount(); }
  };
  expect(said({ skipped: 1, unread: ['ORCH-6'] })).toEqual(['The record of ORCH-6 could not be read. Repair or restore its file in the project folder, then press Retry. Retry']);
  expect(said({ skipped: 2, unread: ['ORCH-6', 'ORCH-7'] })[0]).toMatch(/^The records of ORCH-6, ORCH-7 could not be read\. Repair or restore their files/);
  expect(said({ skipped: 0, absent: ['Gone'] })).toEqual(['Gone is listed, but its roadmap folder does not exist, so nothing of it is shown here. Restore the folder, then press Refresh. Refresh']);
  expect(said({ skipped: 2, unread: ['ORCH-6'] })[1]).toMatch(/^Could not read 1 roadmap entry\./); // one with no name
});

it('keeps decisions during a read failure and shows start help for a partial scan', () => {
  const data = { asks: [{ title: 'Check plan' }], projectWork: { items: [], skipped: 0, unavailable: 'Check permissions.' } };
  const { container, unmount, rerender } = render(<ProjectWork page="home" data={data} />);
  try {
    const view = within(container);
    expect(view.getByRole('alert').textContent).toContain('Project features unavailable. Check permissions.');
    expect(view.getByText('Awaiting your decision (1)')).toBeTruthy();
    expect(view.queryByText('Create your first feature')).toBeNull();
    rerender(<ProjectWork page="home" data={{ projectWork: { items: [], skipped: 1 } }} />);
    expect(view.getByRole('alert').textContent).toContain('Could not read 1');
    expect(view.getByText('Create your first feature')).toBeTruthy();
  } finally {
    unmount();
  }
});
