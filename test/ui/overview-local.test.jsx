import React from 'react';
import { it, expect } from 'vitest';
import { render, fireEvent, within } from '@testing-library/react';
import { model } from '../../src/overview/model.js';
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
    rerender(<ProjectWork page="home" data={data} shell={{ onCreateFeature: () => {} }} />);
    expect(view.getByRole('button', { name: 'New feature' })).toBeTruthy();
    expect(view.queryByText(/compose feature/)).toBeNull();
  } finally {
    unmount();
  }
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
