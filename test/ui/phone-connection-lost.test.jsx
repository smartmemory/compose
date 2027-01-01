/**
 * With the server away, Roadmap and Builds on the phone say so and how old their picture is, start nothing from it, and
 * recover by themselves (COMP-ROOM-ACCEPTANCE C3-F1). The whole phone page, with a server that goes away and comes back.
 */
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import MobileApp from '../../src/mobile/MobileApp.jsx';
import { setSensitiveToken } from '../../src/lib/compose-api.js';

let up;
let state;
let items;
let builds;
let agents;
let reached;
let sockets;
let posts;

class ServerWS {
  constructor() {
    this.readyState = 0;
    sockets.push(this);
    queueMicrotask(() => {
      if (up) { this.readyState = 1; this.onopen?.(); } else this.drop();
    });
  }
  send() {}
  drop() { this.readyState = 3; this.onclose?.(); }
  close() { this.readyState = 3; }
}

const answer = (body, status = 200) => ({ ok: status < 400, status, json: async () => { if (body === undefined) throw new SyntaxError('empty'); return body; } });

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-24T10:00:00Z') });
  localStorage.clear();
  setSensitiveToken('test-token');
  up = true; reached = true; sockets = []; posts = [];
  state = null;
  agents = [];
  items = [{ id: 'one', title: 'First item', status: 'planned' }];
  builds = [{ flowId: 'old', featureCode: 'OLD-1', status: 'complete', completedAt: '2026-12-24T09:00:00Z' }];
  globalThis.WebSocket = ServerWS;
  Element.prototype.scrollIntoView = () => {}; // jsdom has none, the agent page scrolls its log with it
  globalThis.EventSource = class { addEventListener() {} close() {} };
  globalThis.fetch = vi.fn(async (url, opts = {}) => {
    const u = String(url);
    if (opts.method && opts.method !== 'GET') posts.push(u);
    if (!reached) throw new TypeError('Failed to fetch');
    if (!up) return answer(undefined, 503); // what public/m-sw.js answers for a server that is away
    if (u.includes('/api/build/state')) return answer({ state });
    if (u.includes('/api/builds')) return answer({ builds });
    if (u.includes('/api/vision/items')) return answer({ items });
    if (u.includes('/api/agents/tree')) return answer({ agents });
    if (u.includes('/api/vision/gates')) return answer({ gates: [] });
    if (u.includes('/api/ideabox')) return answer({ ideas: [{ id: 'I1', num: 1, title: 'An idea', priority: 'P1' }] });
    return answer({});
  });
});
afterEach(() => { vi.useRealTimers(); setSensitiveToken(null); vi.restoreAllMocks(); });

const pass = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const open = async (tab) => {
  window.history.replaceState({}, '', '/m/' + tab);
  render(<MobileApp />);
  await pass(10);
};
const away = () => act(async () => { up = false; for (const s of [...sockets]) if (s.readyState === 1) s.drop(); });
const notice = () => screen.queryByTestId('mobile-connection-lost');

it('Builds: says the connection is lost and how old the picture is, offers no start, and recovers', async () => {
  await open('builds');
  expect(screen.getByTestId('mobile-build-start').disabled).toBe(false);
  expect(notice()).toBeNull();
  await away();
  expect(notice().textContent).toContain('Connection lost. What you see was read less than a minute ago.');
  expect(screen.getByTestId('mobile-build-start').disabled).toBe(true);
  await pass(5 * 60_000 + 5_000); // between two tries of a client that waits ever longer
  expect(notice().textContent).toContain('read 5 minutes ago');
  expect(screen.getByTestId('mobile-build-history-0').textContent).toContain('OLD-1');

  state = { featureCode: 'NEW-1', status: 'running', flowId: 'n', startedAt: '2026-12-24T10:01:00Z' };
  builds = [{ flowId: 'b2', featureCode: 'ENDED-MEANWHILE', status: 'complete' }];
  up = true;
  await pass(6_000); // also after a long absence
  expect(notice()).toBeNull();
  expect(screen.getByTestId('mobile-build-card').dataset.feature).toBe('NEW-1');
  expect(screen.getByTestId('mobile-build-history-0').textContent).toContain('ENDED-MEANWHILE');
  expect(screen.getByTestId('mobile-build-abort').disabled).toBe(false);
});

it('Builds: a running build stays visible as old, it cannot be stopped or joined by another', async () => {
  state = { featureCode: 'RUN-1', status: 'running', flowId: 'r', startedAt: '2026-12-24T09:59:00Z' };
  await open('builds');
  expect(screen.getByTestId('mobile-build-start-secondary')).toBeTruthy();
  await away();
  expect(screen.getByTestId('mobile-build-card').dataset.feature).toBe('RUN-1');
  expect(screen.getByTestId('mobile-build-abort').disabled).toBe(true);
  expect(screen.queryByTestId('mobile-build-start-secondary')).toBeNull();
});

it('Builds: an open start sheet keeps what was typed and cannot be sent until the connection is back', async () => {
  await open('builds');
  fireEvent.click(screen.getByTestId('mobile-build-start'));
  fireEvent.change(screen.getByTestId('mobile-build-feature-input'), { target: { value: 'TYPED-1' } });
  await away();
  expect(screen.getByTestId('mobile-build-feature-input').value).toBe('TYPED-1');
  expect(screen.getByTestId('mobile-build-submit').disabled).toBe(true);
  up = true;
  await pass(6_000); // also after a long absence
  expect(screen.getByTestId('mobile-build-feature-input').value).toBe('TYPED-1');
  expect(screen.getByTestId('mobile-build-submit').disabled).toBe(false);
  expect(posts.filter((u) => u.includes('/api/build/start'))).toEqual([]);
});

it('Roadmap: says the connection is lost and how old the list is, changes nothing, and recovers', async () => {
  await open('roadmap');
  await away();
  expect(notice().textContent).toContain('What you see was read less than a minute ago');
  expect(screen.getByText('First item')).toBeTruthy();
  expect(screen.getByTestId('mobile-roadmap-fab').disabled).toBe(true);
  fireEvent.click(screen.getByText('First item'));
  await pass(10);
  fireEvent.change(screen.getByTestId('mobile-item-sheet-status'), { target: { value: 'complete' } });
  expect(screen.getByTestId('mobile-item-sheet-save').disabled).toBe(true);
  expect(screen.getByTestId('mobile-item-sheet-delete').disabled).toBe(true);
  expect(screen.getByTestId('mobile-item-conn-add').disabled).toBe(true);
  await pass(2 * 3_600_000 + 5_000);
  expect(notice().textContent).toContain('read 2 hours ago');

  items = [{ id: 'two', title: 'Second item', status: 'planned' }];
  up = true;
  await pass(6_000); // also after a long absence
  expect(notice()).toBeNull();
  expect(screen.getByText('Second item')).toBeTruthy();
  expect(screen.getByTestId('mobile-roadmap-fab').disabled).toBe(false);
  expect(posts).toEqual([]);
});

it.each(['builds', 'roadmap'])('%s opened with the server already away: nothing was read, no empty list is claimed', async (tab) => {
  up = false;
  await open(tab);
  expect(notice().textContent).toContain('Nothing was read yet');
  expect(document.body.textContent).not.toMatch(/No active build|No past builds|No roadmap items yet|HTTP 503/);
  up = true;
  await pass(6_000); // also after a long absence
  expect(notice()).toBeNull();
  expect(document.body.textContent).toMatch(/No active build|First item/);
});

it('the channel is open again but the first read fails: still old, and the read is repeated', async () => {
  await open('builds');
  await away();
  const real = globalThis.fetch;
  globalThis.fetch = vi.fn(async (url, opts) => (String(url).includes('/api/build/state') ? answer(undefined, 503) : real(url, opts)));
  up = true;
  await pass(6_000); // also after a long absence
  expect(notice()).toBeTruthy();
  expect(screen.getByTestId('mobile-build-start').disabled).toBe(true);
  globalThis.fetch = real;
  await pass(6000);
  expect(notice()).toBeNull();
});

it('Ideas: says it too, keeps the list, and recovers without a tap', async () => {
  await open('ideas');
  await away();
  expect(screen.getByRole('alert').textContent).toContain('Connection lost');
  expect(screen.getByText('An idea')).toBeTruthy();
  up = true;
  await pass(6_000); // also after a long absence
  expect(screen.queryByText(/Connection lost/)).toBeNull();
});

it('Agents: spawned agents and waiting gates are read again soon after the server is back, also after a long absence', async () => {
  await open('agents');
  await away();
  await pass(5 * 60_000 + 5_000);
  expect(screen.getByTestId('mobile-section-spawned').textContent).toContain('Connection lost');
  expect(screen.getByTestId('mobile-section-gates').textContent).toContain('Connection lost');
  up = true;
  await pass(6_000);
  expect(screen.getByTestId('mobile-section-spawned').textContent).toContain('No spawned agents.');
  expect(screen.getByTestId('mobile-section-gates').textContent).toContain('No pending gates.');
});

it('Roadmap: a card shows its title and group, never the internal id', async () => {
  items = [{ id: '0f9c2a7e-1111-4222-8333-944455556666', title: 'First item', status: 'planned', group: 'Later' }, { id: '7b1d-untitled', status: 'planned' }];
  await open('roadmap');
  expect(screen.getByText('First item')).toBeTruthy();
  expect(screen.getByTestId('mobile-item-group').textContent).toBe('Later');
  expect(screen.getByText('Untitled')).toBeTruthy();
  expect(document.body.textContent).not.toMatch(/0f9c2a7e|7b1d/);
});

it('Agents: the open page of an agent says its status is the last reading, and that the connection is lost', async () => {
  agents = [{ agentId: 'agent-1', status: 'running', startedAt: '2026-12-24T09:59:00Z' }];
  await open('agents');
  fireEvent.click(screen.getByTestId('mobile-agent-card-agent-1'));
  const page = screen.getByTestId('mobile-agent-detail');
  const status = () => page.querySelector('.m-status-pill').textContent;
  expect([status(), notice()]).toEqual(['running', null]);
  await away();
  await pass(5 * 60_000 + 5_000);
  expect(status()).toBe('Last reading: running');
  expect(page.contains(notice())).toBe(true);
  expect(notice().textContent).toContain('Connection lost. What you see was read 5 minutes ago');

  agents = []; // it ended meanwhile
  up = true;
  await pass(6_000);
  expect([status(), notice()]).toEqual(['ended', null]);
});

it('Agents: the open page notices a connection that is gone while its live channel still counts as open', async () => {
  agents = [{ agentId: 'agent-1', status: 'running', startedAt: '2026-12-24T09:59:00Z' }];
  await open('agents');
  fireEvent.click(screen.getByTestId('mobile-agent-card-agent-1'));
  const status = () => screen.getByTestId('mobile-agent-detail').querySelector('.m-status-pill').textContent;
  expect([status(), notice()]).toEqual(['running', null]);
  reached = false; // the phone lost its network: no channel closes, no read is answered
  await pass(6_000);
  expect(status()).toBe('Last reading: running');
  expect(notice().textContent).toContain('Connection lost. What you see was read less than a minute ago');
  reached = true;
  await pass(6_000);
  expect([status(), notice()]).toEqual(['running', null]);
});
