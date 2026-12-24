// The words a person reads about a start: while its job runs, and after it ended.
import React from 'react';
import { afterEach, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import * as Feature from '../../src/components/roadmap/reader/Feature.jsx';
import { Receipt } from '../../src/components/roadmap/reader/LaunchControl.jsx';
import { LaunchRecovery } from '../../src/components/LaunchRecovery.jsx';

afterEach(cleanup);
const row = { request: 'r1', unit: 'A', job: 'print-a', state: 'accepted' };
const recovery = { rows: [row], error: '', temporary: false, refresh() {}, forget() {}, held: () => false };

it('a feature that is being worked on does not read "Not started"', () => {
  const AtWork = Feature.AtWork ?? React.createContext();
  render(<AtWork.Provider value={new Set(['app:RD-1'])}>
    <Feature.Status value="PLANNED" id="app:RD-1" /><Feature.Status value="PLANNED" id="app:RD-2" /><Feature.Status value="BLOCKED" id="app:RD-1" />
  </AtWork.Provider>);
  expect([...document.querySelectorAll('.rr-status')].map((x) => x.textContent)).toEqual(['Running', 'Not started', expect.stringMatching(/blocked/i)]);
});

it('a receipt says that the job runs, and only calls it unverified when nobody can tell', () => {
  const { rerender } = render(<Receipt receipt={row} running="The job runs now." />);
  expect(screen.getByText('The job runs now.')).toBeTruthy();
  expect(screen.queryByText(/still unverified/)).toBeNull();
  rerender(<Receipt receipt={row} />);
  expect(screen.getByText(/still unverified/)).toBeTruthy();
});

it('the starts of this tab say that the job runs, and how it ended', () => {
  const at = (outcome, settled = []) => <LaunchRecovery recovery={recovery} settled={settled} outcomes={outcome ? { r1: outcome } : {}} />;
  const { rerender, container } = render(at({ state: 'running', end: null }));
  expect(container.textContent).toMatch(/The job runs now\./);
  rerender(at({ state: 'gone', end: 'failed' }, ['r1']));
  expect(container.textContent).toMatch(/The job ended with an error\. You can try the unit again\./);
  rerender(at(null));
  expect(container.textContent).toMatch(/Execution attempt still unverified/);
});
