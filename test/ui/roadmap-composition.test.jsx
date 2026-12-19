import React from 'react';
import { it, expect, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { Combination } from '../../src/components/roadmap/reader/CombinedRoadmap.jsx';
afterEach(cleanup);

it('opens a child by workspace and record ID and keeps launch actions out of the combined view', () => {
  const rollup = { total: 1, done: 0, blocked: 1, uncertain: 0, unavailable: 0 };
  const family = {
    root: 'parent',
    issues: [{ workspace: 'parent', reason: 'Child status changed' }],
    workspaces: [
      {
        id: 'parent',
        rollup,
        rows: [],
        children: ['child'],
        links: [{ workspace: 'child', code: 'ONE', status: 'BLOCKED', recorded: 'COMPLETE', drift: true }],
      },
      {
        id: 'child',
        rollup,
        children: [],
        links: [],
        rows: [{ id: 'ONE', title: 'Work item', status: 'BLOCKED', depends_on: [] }],
      },
    ],
  };
  function View() {
    const [route, set] = React.useState({});
    return <Combination family={family} route={route} go={(next) => set({ ...route, ...next })} />;
  }
  render(<View />);
  expect(screen.getByText('Parent says Complete')).toBeTruthy();
  fireEvent.click(screen.getByText(/links to child records/));
  fireEvent.click(screen.getByRole('button', { name: 'child / ONE' }));
  expect(screen.getByText('ONE · Blocked')).toBeTruthy();
  expect(screen.getByText('Work item')).toBeTruthy();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'nothing' } });
  expect(screen.getByText('Local records · 0')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Launch|Approve|Edit/ })).toBeNull();
});
