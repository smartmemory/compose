/** Before a start: what happens to the project in plain words, and what stops the start. */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useBuildReview } from '../../src/components/build/BuildReview.jsx';
import BuildAllGsdControl from '../../src/components/cockpit/BuildAllGsdControl.jsx';
import { DialogProvider } from '../../src/components/ui/DialogProvider.jsx';

const READY = {
  state: 'ready', project: '/p/shop', name: 'shop', branch: 'main', base: 'abc1234def', subject: 'Add the desk',
  drafts: { count: 2, files: ['src/a.js', 'notes/a very long name of a draft.md'] }, staged: 1, settings: ['.env.local'], kept: [],
};
let start;
let preview;
let calls;
const said = () => screen.getByTestId('start-copy').textContent;

beforeEach(() => {
  start = READY;
  preview = { state: 'ready', digest: 'd', goesOn: false, steps: [] };
  calls = [];
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  globalThis.fetch = vi.fn(async (url, opts = {}) => {
    calls.push({ url: String(url), method: opts.method ?? 'GET' });
    if (String(url).includes('/work-start')) return start ? new Response(JSON.stringify(start)) : new Response('{"error":"x"}', { status: 503 });
    if (String(url).includes('/retry-preview')) return new Response(JSON.stringify(preview));
    if (String(url).includes('/feature-check')) return new Response(JSON.stringify({ state: 'ready', title: 'The desk', plan: null }));
    if (String(url).includes('/all-check')) return new Response(JSON.stringify({ order: [{ code: 'A-1', status: 'PLANNED' }, { code: 'A-2', status: 'PLANNED' }], leftOut: [] }));
    if (String(url).includes('/gsd-check')) return new Response(JSON.stringify({ featureCode: 'A-1', title: 'The desk' }));
    return new Response('{}');
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function Ask({ args, onConfirm = () => {} }) {
  const { review, dialog } = useBuildReview(onConfirm);
  return <><button type="button" onClick={() => review(args)}>ask</button>{dialog}</>;
}
const ask = async (args, onConfirm) => {
  render(<Ask args={args} onConfirm={onConfirm} />);
  fireEvent.click(screen.getByText('ask'));
};

describe('what a start does with the project', () => {
  it('names the own copy, its branch and commit, where the result goes, the drafts and settings that stay behind, and the shared services', async () => {
    await ask({ featureCode: 'A-1', mode: 'feature' });
    await screen.findByTestId('start-copy');
    expect(said()).toContain('works in its own copy of shop, made from the last commit of main (abc1234 Add the desk)');
    expect(said()).toContain('the result is merged into main and the copy is deleted');
    expect(said()).toContain('Not in the copy: 2 files with changes that are not committed.');
    expect(said()).toContain('notes/a very long name of a draft.md');
    expect(said()).toContain('Local settings are not copied: .env.local');
    expect(said()).toContain('Ports, databases and other services are shared');
    expect(screen.getByRole('button', { name: 'Confirm start' }).disabled).toBe(false);
    expect(calls.every((call) => call.method === 'GET')).toBe(true);
  });

  it('a project that cannot be copied stops the start and says why', async () => {
    start = { state: 'held', project: '/p/shop', why: 'No branch is checked out in shop.' };
    const onConfirm = vi.fn();
    await ask({ featureCode: 'A-1', mode: 'feature' }, onConfirm);
    expect((await screen.findByText('No branch is checked out in shop.')).getAttribute('role')).toBe('alert');
    const yes = screen.getByRole('button', { name: 'Confirm start' });
    expect(yes.disabled).toBe(true);
    fireEvent.click(yes);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('a reading that failed is said, claims nothing about drafts, and does not stop the start', async () => {
    start = null;
    await ask({ featureCode: 'A-1', mode: 'feature' });
    await screen.findByTestId('start-copy');
    expect(said()).toContain('could not be read just now');
    expect(said()).not.toContain('nothing stays behind');
    expect(screen.getByRole('button', { name: 'Confirm start' }).disabled).toBe(false);
  });

  it('names earlier unmerged work of the same item only', async () => {
    start = { ...READY, drafts: { count: 0, files: [] }, settings: [], kept: [{ id: '1', code: 'A-1' }, { id: '2', code: 'B-2' }] };
    await ask({ featureCode: 'A-1', mode: 'feature' });
    await screen.findByTestId('start-copy');
    expect(said()).toContain('1 earlier build of A-1 is kept and not merged. This start does not contain that work.');
    expect(said()).toContain('nothing stays behind');
  });

  it('a run that goes on uses the copy it has, not a new one from the branch', async () => {
    start = { ...READY, kept: [{ id: '1', code: 'A-1' }] };
    await ask({ featureCode: 'A-1', mode: 'feature', resume: true });
    await screen.findByTestId('start-copy');
    expect(said()).toContain('goes on in the copy it already has');
    expect(said()).not.toContain('made from the last commit');
    expect(said()).not.toContain('Not in the copy');
  });

  it('a new feature from a description has no copy, so none is promised', async () => {
    await ask({ mode: 'new', description: 'A desk' });
    expect(screen.getByRole('dialog').textContent).toContain('written directly into the project');
    expect(screen.queryByTestId('start-copy')).toBeNull();
    expect(calls.some((call) => call.url.includes('/work-start'))).toBe(false);
  });

  it('Build all and GSD say the same, and a held project never gets to the question', async () => {
    render(<DialogProvider><BuildAllGsdControl /></DialogProvider>);
    fireEvent.click(screen.getByTestId('build-all-gsd-trigger'));
    fireEvent.click(screen.getByTestId('build-all-submit'));
    await screen.findByText('Build these 2 features?');
    expect(said()).toContain('Each build works in its own copy of shop');
    fireEvent.click(screen.getByTestId('dialog-cancel'));
    start = { state: 'held', project: '/p/shop', why: 'No branch is checked out in shop.' };
    fireEvent.change(screen.getByTestId('build-gsd-feature-input'), { target: { value: 'A-1' } });
    fireEvent.click(screen.getByTestId('build-gsd-submit'));
    await waitFor(() => expect(screen.getByTestId('build-all-gsd-error').textContent).toBe('No branch is checked out in shop.'));
    expect(screen.queryByTestId('dialog-confirm')).toBeNull();
  });
});
