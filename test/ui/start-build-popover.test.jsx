import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import StartBuildPopover from '../../src/components/vision/StartBuildPopover.jsx';
import { setSensitiveToken } from '../../src/lib/compose-api.js';

let fetchCalls = [];
let startResponse = { status: 200, body: { started: true } };
let checkResponse = { state: 'ready', title: null, plan: null };

function mockFetch() {
  fetchCalls = [];
  globalThis.fetch = vi.fn(async (url, opts = {}) => {
    fetchCalls.push({ url: String(url), opts });
    if (String(url).includes('/api/build/start')) {
      return new Response(JSON.stringify(startResponse.body), { status: startResponse.status });
    }
    return new Response(JSON.stringify(String(url).includes('/api/build/feature-check') ? checkResponse : {}), { status: 200 });
  });
}

describe('<StartBuildPopover>', () => {
  beforeEach(() => {
    setSensitiveToken('test-token');
    startResponse = { status: 200, body: { started: true } };
    checkResponse = { state: 'ready', title: null, plan: null };
    mockFetch();
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it('prefills the feature code from the item and POSTs /api/build/start with the token', async () => {
    const onClose = vi.fn();
    render(<StartBuildPopover item={{ id: 'ui-uuid-1', title: 'A UI item', featureCode: 'FOO-1' }} onClose={onClose} />);

    const input = screen.getByTestId('start-build-feature-input');
    expect(input.value).toBe('FOO-1');

    await act(async () => { fireEvent.click(screen.getByTestId('start-build-submit')); });
    expect(fetchCalls.some(c => c.url.includes('/api/build/start'))).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm start' }));

    await waitFor(() => expect(fetchCalls.some(c => c.url.includes('/api/build/start'))).toBe(true));
    const call = fetchCalls.find(c => c.url.includes('/api/build/start'));
    expect(call.opts.method).toBe('POST');
    expect(call.opts.headers['x-compose-token']).toBe('test-token');
    const { request, ...asked } = JSON.parse(call.opts.body);
    expect(request).toMatch(/^[0-9a-f-]{36}$/);
    expect(asked).toEqual({ featureCode: 'FOO-1', mode: 'feature', description: '' });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('an item without a code shows no raw id: the question names it by its title, and it is started as itself', async () => {
    const onClose = vi.fn();
    render(<StartBuildPopover item={{ id: 'ui-uuid-2', title: 'no code' }} onClose={onClose} />);

    expect(screen.getByTestId('start-build-feature-input').value).toBe('');
    expect(document.body.textContent).toContain('This item has no code yet');
    expect(document.body.textContent).not.toContain('ui-uuid-2');
    fireEvent.click(screen.getByTestId('start-build-mode-bug'));
    fireEvent.change(screen.getByTestId('start-build-description'), { target: { value: 'crashes on save' } });
    await act(async () => { fireEvent.click(screen.getByTestId('start-build-submit')); });
    expect(fetchCalls.some(c => c.url.includes('/api/build/start'))).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm start' }));

    await waitFor(() => expect(fetchCalls.some(c => c.url.includes('/api/build/start'))).toBe(true));
    const call = fetchCalls.find(c => c.url.includes('/api/build/start'));
    const { request, ...asked } = JSON.parse(call.opts.body);
    expect(request).toMatch(/^[0-9a-f-]{36}$/);
    expect(asked).toEqual({ featureCode: 'ui-uuid-2', mode: 'bug', description: 'crashes on save' });
  });

  const ask = async (answer) => {
    checkResponse = answer;
    render(<StartBuildPopover item={{ id: 'ui-1', title: 'A UI item', featureCode: 'FOO-1' }} onClose={vi.fn()} />);
    await act(async () => { fireEvent.click(screen.getByTestId('start-build-submit')); });
  };

  it('the question shows the title and the plan of what is built (F-11)', async () => {
    await ask({ state: 'ready', title: 'Price first', plan: 'Show the price first' });
    await screen.findByText('Plan: Show the price first');
    await act(async () => {});
    screen.getByText('Price first');
    expect(screen.getByRole('button', { name: 'Confirm start' }).disabled).toBe(false);
  });

  it('distinguishes an unreadable plan from one that has not been written', async () => {
    await ask({ state: 'ready', title: 'Price first', plan: null, planWarning: 'Could not read plan.md.' });
    await screen.findByText('Could not read plan.md.');
    expect(screen.queryByText(/No plan is written yet/)).toBeNull();
  });

  it('says so when no plan is written yet', async () => {
    await ask({ state: 'ready', title: 'Price first', plan: null });
    await screen.findByText(/No plan is written yet/);
    await act(async () => {});
  });

  it('blocks an incomplete review and checks again without dispatching on its own', async () => {
    await ask({});
    const yes = screen.getByRole('button', { name: 'Confirm start' });
    expect(yes.disabled).toBe(true);
    fireEvent.click(yes);
    checkResponse = { state: 'ready', title: 'After recovery', plan: 'Ready now' };
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByText('Plan: Ready now');
    expect(yes.disabled).toBe(false);
    expect(fetchCalls.some(c => c.url.includes('/api/build/start'))).toBe(false);
  });

  it('a held feature cannot be confirmed, and the reason is on the screen', async () => {
    await ask({ state: 'held', why: 'FOO-1 is parked. To build it, first set its status back to planned.' });
    await screen.findByText(/FOO-1 is parked/);
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: 'Confirm start' }));
    expect(fetchCalls.some(c => c.url.includes('/api/build/start'))).toBe(false);
  });

  it('defaults mode to bug for a type:bug item', async () => {
    render(<StartBuildPopover item={{ id: 'b-1', title: 'A bug', type: 'bug', featureCode: 'BUG-7' }} onClose={vi.fn()} />);
    expect(screen.getByTestId('start-build-mode-bug').getAttribute('aria-checked')).toBe('true');
    await act(async () => { fireEvent.click(screen.getByTestId('start-build-submit')); });
    expect(fetchCalls.some(c => c.url.includes('/api/build/start'))).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm start' }));
    await waitFor(() => expect(fetchCalls.some(c => c.url.includes('/api/build/start'))).toBe(true));
    expect(JSON.parse(fetchCalls.find(c => c.url.includes('/api/build/start')).opts.body).mode).toBe('bug');
  });

  it('surfaces a server error (409) and does not close', async () => {
    startResponse = { status: 409, body: { error: 'A build is already active for ui-uuid-1' } };
    const onClose = vi.fn();
    render(<StartBuildPopover item={{ id: 'ui-uuid-1', featureCode: 'FOO-1' }} onClose={onClose} />);

    await act(async () => { fireEvent.click(screen.getByTestId('start-build-submit')); });
    expect(fetchCalls.some(c => c.url.includes('/api/build/start'))).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm start' }));

    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/already active/i));
    expect(onClose).not.toHaveBeenCalled();
  });
});
