// A11 F3: what a completion lacks is said before anyone fills in the form or approves.
import React from 'react';
import { it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import CompletionReview from '../../src/components/roadmap/reader/CompletionReview.jsx';

afterEach(cleanup);
const row = { project: 'app', level: 'feature', status: 'PLANNED', code: 'ABC-1' };
const data = (extra) => ({ enrollment: { project: 'app' }, writableProjects: ['app'], workspace: 'suite',
  completionReview: { repositories: ['app'], approve: true, ...extra } });

it('names what is missing instead of offering a completion that cannot be stored', () => {
  const view = render(<CompletionReview row={row} data={data({ missing: 'This roadmap does not keep its changes in Git.' })} refresh={() => {}} />);
  expect(screen.getByText('This roadmap does not keep its changes in Git.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Review completion' })).toBeNull();
  view.rerender(<CompletionReview row={row} data={data()} refresh={() => {}} />);
  expect(screen.getByRole('button', { name: 'Review completion' })).toBeTruthy();
});

it('offers a completion for an open task, and none for an initiative or finished work', () => {
  const show = (extra) => <CompletionReview row={{ ...row, ...extra }} data={data()} refresh={() => {}} />;
  const view = render(show({ itemLevel: 'task' }));
  expect(screen.getByRole('button', { name: 'Review completion' })).toBeTruthy();
  for (const extra of [{ itemLevel: 'initiative' }, { itemLevel: 'task', status: 'COMPLETE' }]) {
    view.rerender(show(extra));
    expect(screen.queryByText('Record completed work')).toBeNull();
  }
});
