// The words a person reads about a start: while its job runs, and after it ended.
import React from 'react';
import { afterEach, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import * as Feature from '../../src/components/roadmap/reader/Feature.jsx';
import { Receipt } from '../../src/components/roadmap/reader/LaunchControl.jsx';
import { LaunchRecovery } from '../../src/components/LaunchRecovery.jsx';
import * as dispatch from '../../lib/roadmap-dispatch.js';

const { overWords } = dispatch;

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
  const entries = [{ id: 'A', launchable: true, retry: { of: 'r1' } }];
  const at = (outcome, settled = []) => <LaunchRecovery recovery={recovery} entries={entries} settled={settled} outcomes={outcome ? { r1: outcome } : {}} />;
  const { rerender, container } = render(at({ state: 'running', end: null }));
  expect(container.textContent).toMatch(/The job runs now\./);
  rerender(at({ state: 'gone', end: 'failed' }, ['r1']));
  expect(container.textContent).toMatch(/The job ended with an error\. You can try the unit again\./);
  rerender(at(null));
  expect(container.textContent).toMatch(/Execution attempt still unverified/);
});

it('a start whose wave step is still taken is never said to be free (C9-G08-2)', () => {
  const left = 'It is a step of a wave, and the step stays taken until this runs.';
  const { container } = render(<LaunchRecovery recovery={recovery} settled={['r1']} outcomes={{ r1: { state: 'gone', end: 'stopped', left } }} />);
  expect(container.textContent).toContain('was stopped. ' + left);
  expect(container.textContent).not.toMatch(/again/);
  expect(overWords?.({ state: 'gone', end: 'stopped', left })).toMatch(/was stopped\. It is a step of a wave/);
  expect(overWords?.({ state: 'gone', end: 'stopped', left })).not.toMatch(/again/);
});

it('only a start with a new try on offer is said to be free for one (C9-G08-6)', () => {
  const ended = { state: 'gone', end: 'ended' };
  const words = (entries) => {
    const { container } = render(<LaunchRecovery recovery={recovery} entries={entries} settled={['r1']} outcomes={{ r1: ended }} />);
    const text = container.textContent;
    cleanup();
    return text;
  };
  const waitsForReview = [[], [{ id: 'A', launchable: false, why: 'x', retry: { of: 'r1' } }], [{ id: 'A', launchable: true, retry: { of: 'other' } }]];
  for (const entries of waitsForReview) {
    expect(words(entries)).toMatch(/The job has ended\./);
    expect(words(entries)).not.toMatch(/again/);
    expect(overWords(ended, entries, 'r1')).toBe('The job has ended.');
  }
  const free = [{ id: 'A', launchable: true, retry: { of: 'r1' } }];
  expect(words(free)).toMatch(/You can try the unit again\./);
  expect(overWords(ended, free, 'r1')).toBe('The job has ended. It can be tried again.');
});
