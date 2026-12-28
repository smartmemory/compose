import React, { useState } from 'react';
import { expect, it, afterEach } from 'vitest';
import { cleanup, render, screen, fireEvent, within } from '@testing-library/react';
import { ParallelPaths } from '../../src/components/roadmap/reader/ParallelPaths.jsx';
import { catalog } from '../../src/components/roadmap/reader/model.js';
import { parallelAddress } from '../../src/components/roadmap/reader/navigation.js';

const row = (id, depends_on = [], parent = 'one', status = 'PLANNED') => ({
  id,
  depends_on,
  title: 'Build ' + id,
  parent,
  status,
});
const index = catalog([
  row('base', [], 'two'),
  row('a', ['base']),
  row('b', ['base']),
  row('short'),
  row('ship', ['a', 'b', 'short']),
  row('missing', ['unknown']),
  row('held', [], 'one', 'BLOCKED'),
]);
const data = {
  blocks: [
    { id: 'one', title: 'App' },
    { id: 'two', title: 'Foundation' },
  ],
};
function View() {
  const [route, set] = useState(parallelAddress('', 'one'));
  return <ParallelPaths {...{ index, data, route }} go={(changes) => set((old) => ({ ...old, ...changes }))} />;
}
afterEach(cleanup);
const button = (name) => screen.getByRole('button', { name });
it('keeps off-group inputs, differentiates parallel inputs and inspects independently of a target', () => {
  render(<View />);
  expect(screen.getByText('3 remaining steps')).toBeTruthy();
  expect(screen.getByText('1 outside scope')).toBeTruthy();
  expect(screen.getByText('Tied critical paths')).toBeTruthy();
  fireEvent.click(button('Critical only'));
  expect(screen.queryByRole('button', { name: /short ·/ })).toBeNull();
  fireEvent.click(button('Rows'));
  expect(button(/base Critical/)).toBeTruthy();
  fireEvent.click(button('Diagram'));
  fireEvent.click(button(/base · Build/));
  expect(screen.getByText('3 remaining steps')).toBeTruthy();
  fireEvent.click(button('Set as target'));
  expect(screen.getByText('1 remaining step')).toBeTruthy();
  fireEvent.click(button('Longest in scope'));
  expect(screen.getByText('3 remaining steps')).toBeTruthy();
});
it('lets a user investigate blocked and unknown records without presenting either as ready', () => {
  render(<View />);
  fireEvent.click(button(/Needs review/));
  fireEvent.click(button(/missing Build missing/));
  expect(screen.getByText(/Path unknown/)).toBeTruthy();
  expect(screen.queryByText(/remaining step/)).toBeNull();
  fireEvent.change(screen.getByLabelText('Find path target'), { target: { value: 'held' } });
  fireEvent.click(button(/held Build held/));
  expect(screen.getByText('Blocked path')).toBeTruthy();
  expect(within(screen.getByLabelText('Selected step')).getByText('Blocked')).toBeTruthy();
});

it('shows independent starts including outside inputs but excludes blocked and uncertain picks', () => {
  const route = {
    ...parallelAddress('', '', '', 'picked'),
    picks: JSON.stringify(['a', 'short', 'held', 'missing', 'gone']),
  };
  function Draft() {
    const [view, set] = useState(route);
    return <ParallelPaths {...{ index, data }} route={view} go={(changes) => set((old) => ({ ...old, ...changes }))} />;
  }
  render(<Draft />);
  expect(screen.getByText('1 no longer open or available in this scope')).toBeTruthy();
  expect(button(/Blocked 1/)).toBeTruthy();
  expect(button(/Needs review 1/)).toBeTruthy();
  fireEvent.click(button('Parallel starts · 2'));
  expect(button('base Build base Outside selection')).toBeTruthy();
  expect(button('short Build short')).toBeTruthy();
  fireEvent.click(button('Close'));
  fireEvent.click(button('Critical only'));
  expect(screen.queryByRole('button', { name: /short ·/ })).toBeNull();
  expect(button(/base · Build base/)).toBeTruthy();
});

it('keeps a full backlog navigable without rendering every card or dropping later rows', () => {
  const items = Array.from({ length: 270 }, (_, n) => row('repo:' + String(n).padStart(3, '0')));
  const route = parallelAddress('', '', '', 'backlog');
  render(<ParallelPaths data={data} index={catalog(items)} route={route} />);
  expect(button('Parallel starts · 270')).toBeTruthy();
  expect(screen.getByText(/Large path shown as rows/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: /repo:040/ })).toBeNull();
  fireEvent.click(button('Show more in stage 1'));
  expect(button(/repo:040/)).toBeTruthy();
});
