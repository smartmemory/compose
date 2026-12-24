/** COMP-V2-GAPS-WAVE-2 (B-DS4): the design page comes back after a break without a gap, and says so when that is not possible. */
import React from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';

vi.mock('../../src/lib/wsFetch.js', async (orig) => ({ ...(await orig()), wsFetch: vi.fn() }));
vi.mock('@/components/ui/DialogProvider.jsx', () => ({ usePrompt: () => vi.fn() }));

import { wsFetch } from '../../src/lib/wsFetch.js';
import { useDesignStore } from '../../src/components/vision/useDesignStore.js';
import DesignView from '../../src/components/vision/DesignView.jsx';

const marks = { author: { kind: 'person', name: 'dana' }, item: null, about: { design: 1, work: { commit: null, uncommitted: null, plan: null } } };
const text = (content, role = 'human') => ({ role, type: 'text', content, ...marks });
const session = (messages, extra) => ({ id: 'd1', scope: 'product', featureCode: null, status: 'active', messages, decisions: [], ...extra });
const answer = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });

class Channel {
  static all = [];
  static get now() { return Channel.all.at(-1); }
  constructor(url) { this.url = new URL(url, 'http://x'); this.on = {}; this.readyState = 1; Channel.all.push(this); }
  addEventListener(type, fn) { (this.on[type] ??= []).push(fn); }
  close() { this.readyState = 2; this.closed = true; }
  send(type, data, id) { act(() => { const e = { data: JSON.stringify(data), lastEventId: id }; this.on[type]?.forEach((fn) => fn(e)); if (type === 'error') this.onerror?.(e); }); }
  drop(state) { this.readyState = state; act(() => { this.on.error?.forEach((fn) => fn({})); this.onerror?.({}); }); }
}
let saved; let loads;

beforeEach(() => {
  localStorage.clear();
  Channel.all = [];
  loads = 0;
  globalThis.EventSource = Channel;
  Element.prototype.scrollIntoView = () => {};
  saved = { session: session([text('one')]), stream: { cursor: 'aa.1', working: false, reply: null } };
  wsFetch.mockImplementation(async (url) => {
    if (url.includes('/design/earlier')) return answer({ designs: [] });
    loads += 1;
    return answer(saved);
  });
});
afterEach(() => { cleanup(); vi.useRealTimers(); useDesignStore.getState().disconnectSSE(); useDesignStore.getState().reset(); });
const open = async () => { render(<DesignView />); await screen.findByText('one'); };

test('the page connects from where the saved design stands, and shows an answer that is half written', async () => {
  saved.stream = { cursor: 'aa.7', working: true, reply: { ...marks, author: { kind: 'agent', name: 'claude' }, content: 'Half an ' } };
  await open();
  expect(Channel.now.url.searchParams.get('after')).toBe('aa.7');
  Channel.now.send('text', { content: 'answer' }, 'aa.8');
  expect(screen.getByText('Half an answer')).toBeTruthy();
});

test('after a restart a message without an answer says so, and no agent is said to think', async () => {
  await open();
  expect(screen.queryByText('Agent thinking...')).toBeNull();
  expect(screen.getByTestId('design-unanswered').textContent).toContain('no agent is working on it');
  Channel.now.send('ack', { messageCount: 2, message: text('two'), decisions: [] }, 'aa.2');
  expect(screen.getByText('Agent thinking...')).toBeTruthy();
  expect(screen.queryByTestId('design-unanswered')).toBeNull();
});

test('a message of another page comes in at its place, once', async () => {
  await open();
  const ack = { messageCount: 2, message: text('two'), decisions: [] };
  Channel.now.send('ack', ack, 'aa.2');
  Channel.now.send('ack', ack, 'aa.2');
  expect(screen.getAllByText('two')).toHaveLength(1);
  expect(loads).toBe(1);
});

test('a gap in the messages loads the design again', async () => {
  await open();
  saved = { session: session([text('one'), text('two'), text('three')]), stream: { cursor: 'aa.3', working: false, reply: null } };
  Channel.now.send('ack', { messageCount: 3, message: text('three'), decisions: [] }, 'aa.3');
  expect(await screen.findByText('two')).toBeTruthy();
});

test('when the browser gives up, the page connects again from the last event it has', async () => {
  await open();
  Channel.now.send('ack', { messageCount: 2, message: text('two'), decisions: [] }, 'aa.2');
  vi.useFakeTimers();
  Channel.now.drop(0);
  await vi.advanceTimersByTimeAsync(5000);
  expect(Channel.all).toHaveLength(1);
  Channel.now.drop(2);
  await vi.advanceTimersByTimeAsync(5000);
  expect(Channel.all).toHaveLength(2);
  expect(Channel.now.url.searchParams.get('after')).toBe('aa.2');
});

test('when too much was missed the page loads the design again and says so', async () => {
  await open();
  saved = { session: session([text('one'), text('much later')]), stream: { cursor: 'bb.9', working: false, reply: null } };
  Channel.now.send('reload', { reason: 'missed' }, 'bb.9');
  expect(await screen.findByText('much later')).toBeTruthy();
  expect(screen.getByText(/not everything could be sent again\. The design was loaded again/)).toBeTruthy();
  expect(Channel.now.url.searchParams.get('after')).toBe('bb.9');
  act(() => screen.getByRole('button', { name: 'Close' }).click());
  expect(screen.queryByText(/not everything could be sent again/)).toBeNull();
});

test('a completed design stays completed when the connection drops', async () => {
  saved.session = session([text('one')], { status: 'complete', documentFile: null });
  await open();
  Channel.now.drop(0);
  expect(screen.getByText('Design complete.')).toBeTruthy();
});

test('an answer about a design that is not open any more is not shown', async () => {
  await open();
  const late = Channel.now;
  let release;
  wsFetch.mockImplementationOnce(() => new Promise((r) => { release = () => r(answer({ session: session([text('late')]) })); }));
  const slow = useDesignStore.getState().hydrate('product', null);
  saved = { session: session([text('of RD-4')], { id: 'd2', scope: 'feature', featureCode: 'RD-4' }), stream: { cursor: 'cc.1', working: false, reply: null } };
  await act(() => useDesignStore.getState().hydrate('feature', 'RD-4'));
  release();
  await act(() => slow);
  late.send('text', { content: 'stray' }, 'aa.5');
  await waitFor(() => expect(screen.getByText('of RD-4')).toBeTruthy());
  expect(screen.queryByText('late')).toBeNull();
  expect(screen.queryByText('stray')).toBeNull();
});
