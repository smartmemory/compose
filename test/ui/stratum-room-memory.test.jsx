/** COMP-V2-ACCEPTANCE-FIXES-1 (report-q, point 3): a reload of the Stratum room keeps search, filter and the open run, per project. */
import React from 'react';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const seen = vi.hoisted(() => ({ list: null, old: false }));
vi.mock('@smartmemory/stratum-ui', () => ({
  DataClientProvider: ({ children }) => children,
  NavProvider: ({ children }) => children,
  GatesInbox: () => null,
  RunsList: (props) => {
    seen.list = props;
    return <div>
      <output>{props.filter + '|' + (props.query ?? 'none')}</output>
      <button onClick={() => props.onFilterChange('failed')}>failed</button>
      {!seen.old && <input aria-label="search" value={props.query} onChange={(e) => props.onQueryChange(e.target.value)} />}
      <button onClick={() => props.onOpenRun('r7')}>open r7</button>
    </div>;
  },
  RunDetail: ({ runId, stepId, onSelectStep, onBack }) => <div>
    <p>{'run ' + runId + ' step ' + stepId}</p>
    <button onClick={() => onSelectStep('s2')}>s2</button><button onClick={onBack}>back</button>
  </div>,
}));
vi.mock('../../src/components/cockpit/StratumBuilderPane.jsx', () => ({ default: () => null }));
import StratumView from '../../src/components/cockpit/StratumView.jsx';

const client = { listRuns: async () => [], getRun: async () => null, listGates: async () => [] };
const open = (id = 'desk') => render(<StratumView client={client} host={{ workspace: { id, root: '/w/' + id } }} />);
const reload = (id) => { cleanup(); return open(id); };
beforeEach(() => { sessionStorage.clear(); seen.old = false; });
afterEach(cleanup);

it('keeps search and filter', () => {
  open();
  fireEvent.click(screen.getByText('failed'));
  fireEvent.change(screen.getByLabelText('search'), { target: { value: 'export' } });
  reload();
  expect(screen.getByText('failed|export')).toBeTruthy();
});
it('keeps the open run and its step until the person goes back', () => {
  open();
  fireEvent.click(screen.getByText('open r7'));
  fireEvent.click(screen.getByText('s2'));
  reload();
  expect(screen.getByText('run r7 step s2')).toBeTruthy();
  fireEvent.click(screen.getByText('back'));
  reload();
  expect(screen.queryByText(/run r7/)).toBeNull();
});
it('shows nothing of one project in another', () => {
  open();
  fireEvent.click(screen.getByText('open r7'));
  reload('other');
  expect(screen.queryByText(/run r7/)).toBeNull();
  expect(screen.getByText('recent|')).toBeTruthy();
});
it('works with a Stratum whose list keeps its own search, and with a damaged memory', () => {
  seen.old = true;
  sessionStorage.setItem('compose:stratum-runs:desk', '{"filter":7,"run":"x"');
  open();
  fireEvent.click(screen.getByText('failed'));
  reload();
  expect(screen.getByText('failed|')).toBeTruthy();
});
