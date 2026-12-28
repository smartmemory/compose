/** launch-way-on.test.jsx (A07-X12): Control and an open item say what to do when work cannot be started from there. */
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('../../src/components/roadmap/reader/useExecution.js', () => ({
  useExecution: () => ({ reading: { entries: [], complete: true, receipts: [], settled: [] }, busy: [], free: 1, slots: { free: 1, max: 4 }, refresh() {} }),
}));
import { LaunchControl } from '../../src/components/roadmap/reader/LaunchControl.jsx';
import ItemDetailPanel from '../../src/components/vision/ItemDetailPanel.jsx';

beforeEach(() => { globalThis.WebSocket = class { close() {} }; });
afterEach(cleanup);
const go = vi.fn();
const control = async (over, writableProjects) => {
  const row = { id: 'app:RD-1', code: 'RD-1', project: 'app', product: 'app', status: 'PLANNED', commitment: 'backlog', depends_on: [], ...over };
  render(<LaunchControl row={row} go={go} index={{ byId: new Map([[row.id, row]]) }} observations={{ rows: [], refresh() {} }}
    data={{ workspace: 'w', revision: 'r', features: [row], references: [], writableProjects }} handoffs={{ records: [], refresh() {} }} />);
  await act(async () => {});
  return document.body.textContent;
};

it('a feature outside the active plan: Control leads to the place where it is chosen', async () => {
  expect(await control({}, ['app'])).toContain('Needs active plan approval');
  fireEvent.click(screen.getByRole('button', { name: 'Choose the active plan in Planning' }));
  expect(go).toHaveBeenCalledWith({ mode: 'plan' });
});

it('a project whose roadmap cannot be changed here: Control names the start in the terminal', async () => {
  expect(await control({}, [])).toContain('/compose build RD-1');
  expect(screen.queryByRole('button', { name: 'Choose the active plan in Planning' })).toBeNull();
});

it('a feature in the active plan needs neither', async () => {
  expect(await control({ commitment: 'active' }, ['app'])).not.toMatch(/compose build|in Planning/);
});

const panel = (item) => {
  const noop = () => {};
  render(<ItemDetailPanel item={item} items={[]} connections={[]} gates={[]} onUpdate={noop} onDelete={noop} onCreateConnection={noop}
    onDeleteConnection={noop} onSelect={noop} onClose={noop} onPressureTest={noop} onResolveGate={noop} />);
  return screen.queryByTestId('item-start-terminal')?.textContent;
};
it.each([
  ['an open feature', { type: 'feature', status: 'planned' }, '/compose build RD-1'],
  ['an open bug', { type: 'bug', status: 'planned' }, '/compose fix RD-1'],
  ['a finished feature', { type: 'feature', status: 'complete' }, undefined],
])('%s has a Start button and its terminal command only while it is open', (_, over, command) => {
  const said = panel({ id: 'i', title: 'T', lifecycle: { featureCode: 'RD-1', currentPhase: 'explore_design' }, ...over });
  expect(Boolean(screen.queryByTestId('item-start-build'))).toBe(Boolean(command));
  if (command) expect(said).toContain(command); else expect(said).toBeUndefined();
});
