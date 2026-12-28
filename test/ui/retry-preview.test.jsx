/**
 * What a retry runs again, in the question before it starts (COMP-ROOM-BUILD, row B-RT).
 */
import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import PastBuildsView from '../../src/components/vision/PastBuildsView.jsx';
import { setSensitiveToken } from '../../src/lib/compose-api.js';

const build = { featureCode: 'RT-1', mode: 'feature', status: 'failed', flowId: 'run-origin', completedAt: '2026-12-24T07:41:23.967Z', durationMs: 1000 };
const ready = {
  state: 'ready', digest: 'a'.repeat(64), goesOn: true, why: 'The earlier run is still open.',
  runAgain: [{ label: 'Check the copy', note: '2 of 3 parts passed' }], conditional: [{ label: 'Repair', when: 'only if a step before it fails' }],
  notRun: [{ label: 'Notes', why: 'was skipped' }], kept: [{ label: 'Read the plan' }], invalidated: [{ label: 'Old check' }],
  joins: [{ label: 'Bring together', has: ['Left branch'], needs: ['Right branch'], without: [] }],
  reopens: [], notes: ['The task was not recorded.'],
};
const startsOver = { ...ready, digest: 'b'.repeat(64), goesOn: false, why: 'The earlier run was stopped.', kept: [], invalidated: null, joins: [], notes: [] };

let answers; let posts; let previews;
beforeEach(() => {
  setSensitiveToken('test-token');
  answers = { preview: [ready], start: [{ status: 200, body: { started: true } }] };
  posts = []; previews = [];
  globalThis.fetch = vi.fn(async (url, opts = {}) => {
    if (String(url).includes('/api/build/retry-preview')) {
      previews.push(String(url));
      const next = answers.preview.length > 1 ? answers.preview.shift() : answers.preview[0];
      return next.status ? new Response(JSON.stringify(next.body), { status: next.status }) : new Response(JSON.stringify(next));
    }
    posts.push(JSON.parse(opts.body));
    const next = answers.start.shift();
    return new Response(JSON.stringify(next.body), { status: next.status });
  });
});
afterEach(() => vi.restoreAllMocks());

const open = () => { render(<PastBuildsView builds={[build]} />); fireEvent.click(screen.getByTestId('past-build-retry')); };
const part = name => screen.getByRole('region', { name });

describe('the question before a retry', () => {
  it('names what runs again, what is kept, what no longer counts and what a join needs, before anything starts', async () => {
    open();
    expect(screen.getByText(/Working out what the retry runs again/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Confirm/ }).disabled).toBe(true);
    await screen.findByRole('button', { name: 'Confirm continue' });
    expect(within(part('Runs again')).getByText('Check the copy')).toBeTruthy();
    expect(part('Runs again').textContent).toContain('2 of 3 parts passed');
    expect(part('Runs only if needed').textContent).toContain('Repair');
    expect(part('Kept, does not run again').textContent).toContain('Read the plan');
    expect(part('Results that no longer count').textContent).toContain('Old check');
    expect(part('Bring together brings several steps together').textContent).toMatch(/Has.*Left branch.*Still needs.*Right branch/);
    expect(part('Does not run').textContent).toContain('was skipped');
    expect(screen.getByText('The task was not recorded.')).toBeTruthy();
    expect(new URL(previews[0], 'http://x').searchParams.get('completedAt')).toBe(build.completedAt);
    expect(document.body.textContent).not.toMatch(/run-origin|aaaaaa/);
    expect(posts).toHaveLength(0);
  });

  it('sends back the answer the person saw', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm continue' }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].retryOf).toEqual({ completedAt: build.completedAt, flowId: 'run-origin', preview: ready.digest });
  });

  it('keeps nothing when the run starts over, and calls unread results unknown', async () => {
    answers.preview = [startsOver];
    open();
    await screen.findByRole('button', { name: 'Confirm restart' });
    expect(part('Kept, does not run again').textContent).toContain('Nothing is kept.');
    expect(part('Results that no longer count').textContent).toContain('Unknown');
  });

  it('shows the new answer when the state changed, and starts only with that one', async () => {
    answers.start = [{ status: 409, body: { error: 'changed', preview: startsOver } }, { status: 200, body: { started: true } }];
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm continue' }));
    const again = await screen.findByRole('button', { name: 'Confirm restart' });
    expect(screen.getByRole('alert').textContent).toMatch(/has changed.*Nothing was started/);
    fireEvent.click(again);
    await waitFor(() => expect(posts).toHaveLength(2));
    expect(posts[1].retryOf.preview).toBe(startsOver.digest);
  });

  it('keeps the question open after a refusal, although a reload of the list takes the row away', async () => {
    answers.start = [{ status: 409, body: { error: 'changed', preview: startsOver } }];
    const onRefresh = vi.fn(() => rerender(<PastBuildsView builds={[build]} loading onRefresh={onRefresh} />));
    const { rerender } = render(<PastBuildsView builds={[build]} onRefresh={onRefresh} />);
    fireEvent.click(screen.getByTestId('past-build-retry'));
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm continue' }));
    await screen.findByRole('button', { name: 'Confirm restart' });
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it('reloads the list when the attempt can no longer be retried at all', async () => {
    answers.start = [{ status: 409, body: { error: 'Refusing to start the retry. A newer one exists.', preview: { state: 'blocked', why: 'A newer one exists.' } } }];
    const onRefresh = vi.fn(); const said = vi.fn();
    window.addEventListener('compose:notify', said, { once: true });
    render(<PastBuildsView builds={[build]} onRefresh={onRefresh} />);
    fireEvent.click(screen.getByTestId('past-build-retry'));
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm continue' }));
    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1));
    expect(said.mock.calls[0][0].detail.message).toContain('A newer one exists.');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('says that it cannot be worked out, starts nothing and asks again on request', async () => {
    answers.preview = [{ state: 'unavailable', why: 'The installed Stratum is too old for it.' }, ready];
    open();
    expect(await screen.findByText('The installed Stratum is too old for it.')).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Confirm/ }).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByRole('button', { name: 'Confirm continue' });
  });

  it('says why a retry is not possible now', async () => {
    answers.preview = [{ status: 409, body: { error: 'This is not the latest attempt.' } }];
    open();
    expect(await screen.findByText('This is not the latest attempt.')).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Confirm/ }).disabled).toBe(true);
    expect(posts).toHaveLength(0);
  });
});
