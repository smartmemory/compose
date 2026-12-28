/**
 * A page and its project (COMP-ROOM-ACCEPTANCE C6-D-3). The computer goes on to another project while a page is open: what the
 * page shows and where it writes stay one project, the page says so, and it changes only when the person agrees.
 * The whole phone page against a server with two projects, as server/index.js serves them.
 */
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import MobileApp from '../../src/mobile/MobileApp.jsx';
import { WorkspaceProvider, useWorkspace } from '../../src/contexts/WorkspaceContext.jsx';
import { setSensitiveToken } from '../../src/lib/compose-api.js';
import { setWorkspaceId } from '../../src/lib/wsFetch.js';
import { createReconnectingWS } from '../../src/lib/wsReconnect.js';
import { filesWsUrl, visionWsUrl } from '../../src/lib/wsUrl.js';
import { createAgentStream, defaultAgentStreamUrl } from '../../src/lib/agentStream.js';
import ProjectNotice from '../../src/components/shared/ProjectNotice.jsx';

let active, projects, open, sockets, writes, up, slow, reload;

const answer = (body, status = 200) => ({ ok: status < 400, status, headers: new Headers(), clone() { return this; }, json: async () => body });
const hydrate = (id) => ({ type: 'hydrate', workspaceId: id, items: projects[id], connections: [], gates: [], sessions: [] });

class ServerWS {
  constructor(url) {
    this.readyState = 0;
    this.named = new URL(url).searchParams.get('workspaceId');
    this.project = this.named ?? active;
    sockets.push(this);
    queueMicrotask(() => {
      if (!up || !open.has(this.project)) { this.drop(); return; }
      if (this.readyState === 3) return;
      this.readyState = 1; this.onopen?.(); this.tell(hydrate(this.project));
    });
  }
  tell(msg) { if (this.readyState === 1) this.onmessage?.({ data: JSON.stringify(msg) }); }
  send() {}
  drop() { this.readyState = 3; this.onclose?.(); }
  close() { this.readyState = 3; }
}

const pass = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const show = (id) => { for (const s of sockets) if (s.project === id) s.tell(hydrate(id)); };
/** The desk opens another project, as the server tells it: pages that name no project are closed, the others are told. */
const deskOpens = (id) => act(async () => {
  active = id; open.add(id);
  for (const s of [...sockets]) if (s.readyState === 1) { if (s.named) s.tell({ type: 'projectSwitched' }); else s.drop(); }
});

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-26T10:00:00Z') });
  localStorage.clear(); setSensitiveToken('test-token'); setWorkspaceId(null);
  active = 'level-desk'; up = true; slow = null; sockets = []; writes = []; open = new Set(['level-desk']);
  projects = {
    'level-desk': [{ id: 'l1', title: 'Level item', type: 'feature', status: 'planned' }],
    'edit-desk': [{ id: 'e1', title: 'Edit item', type: 'feature', status: 'planned' }],
  };
  reload = vi.fn();
  globalThis.WebSocket = ServerWS;
  globalThis.EventSource = class { addEventListener() {} close() {} };
  globalThis.fetch = vi.fn(async (url, opts = {}) => {
    const u = String(url), method = opts.method ?? 'GET';
    const named = new Headers(opts.headers).get('x-compose-workspace-id');
    if (!up) return answer({}, 503);
    if (u.endsWith('/api/workspace')) return answer({ id: active, root: '/work/' + active, source: 'boot', ...(named && named !== active && { served: open.has(named) }) });
    const project = named ?? active;
    if (!open.has(project)) return answer({ code: 'WorkspaceUnknown', error: 'not open' }, 400);
    if (u.endsWith('/api/vision/items') && method === 'POST') {
      if (slow) await slow;
      const item = { id: 'new' + writes.length, ...JSON.parse(opts.body) };
      writes.push([project, item.title]); projects[project] = [...projects[project], item]; show(project);
      return answer(item, 201);
    }
    if (u.endsWith('/api/vision/items')) return answer({ items: projects[project] });
    if (method !== 'GET') { writes.push([project, method + ' ' + u]); return answer({}); }
    if (u.includes('/api/build/state')) return answer({ state: null });
    if (u.includes('/api/builds')) return answer({ builds: [] });
    if (u.includes('/api/vision/gates')) return answer({ gates: [] });
    if (u.includes('/api/ideabox')) return answer({ ideas: [], killed: [] });
    return answer({});
  });
});
afterEach(() => { vi.useRealTimers(); setSensitiveToken(null); setWorkspaceId(null); vi.restoreAllMocks(); });

const phone = async (tab = 'roadmap') => {
  window.history.replaceState({}, '', '/m/' + tab);
  render(<WorkspaceProvider reload={reload}><MobileApp /></WorkspaceProvider>);
  await pass(1000);
};
const listed = () => screen.queryByTestId('mobile-roadmap-list')?.textContent ?? '';
const notice = () => screen.queryByTestId('project-elsewhere');
const type = (title) => fireEvent.change(screen.getByTestId('mobile-create-title'), { target: { value: title } });

it('the phone names its project', async () => {
  await phone();
  expect(screen.getByTestId('mobile-project').textContent).toBe('level-desk');
  expect(notice()).toBeNull();
});

it('after a switch on the desk the phone shows and writes one project, and says which', async () => {
  await phone();
  await deskOpens('edit-desk');
  await pass(3000);
  expect(listed()).toContain('Level item');
  expect(listed()).not.toContain('Edit item');
  expect(screen.getByTestId('mobile-project').textContent).toBe('level-desk');
  expect(notice().textContent).toContain('The computer now shows edit-desk. This page stays on level-desk, and what you save goes there.');

  fireEvent.click(screen.getByTestId('mobile-roadmap-fab'));
  type('Made after the switch');
  fireEvent.click(screen.getByTestId('mobile-create-submit'));
  await pass(1000);
  expect(writes).toEqual([['level-desk', 'Made after the switch']]);
  expect(listed()).toContain('Made after the switch');
  expect(listed()).not.toContain('Edit item');

  await deskOpens('level-desk');
  await pass(1000);
  expect(notice()).toBeNull();
});

it('text typed and a change under way at the switch stay in their project', async () => {
  await phone();
  fireEvent.click(screen.getByTestId('mobile-roadmap-fab'));
  type('Typed before the switch');
  await deskOpens('edit-desk');
  await pass(3000);
  expect(screen.getByTestId('mobile-create-title').value).toBe('Typed before the switch');
  let go; slow = new Promise((done) => { go = done; });
  fireEvent.click(screen.getByTestId('mobile-create-submit'));
  await deskOpens('level-desk');
  await deskOpens('edit-desk');
  await pass(3000);
  expect(listed()).not.toContain('Edit item'); // the waiting row stands in the list of its own project
  await act(async () => { go(); });
  await pass(1000);
  expect(writes).toEqual([['level-desk', 'Typed before the switch']]);
  expect(projects['edit-desk']).toHaveLength(1);
  expect(listed()).toContain('Typed before the switch');
});

it('a phone that was offline or asleep during the switch comes back to its own project and says so', async () => {
  await phone();
  await act(async () => { up = false; for (const s of [...sockets]) if (s.readyState === 1) s.drop(); });
  await deskOpens('edit-desk');
  await pass(60_000);
  up = true;
  await pass(7000);
  expect(listed()).toContain('Level item');
  expect(listed()).not.toContain('Edit item');
  expect(notice().textContent).toContain('This page stays on level-desk');

  // Asleep with a connection that never said it was closed: looked up when the page is seen again.
  await deskOpens('level-desk');
  await pass(1000);
  expect(notice()).toBeNull();
  active = 'edit-desk';
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  await pass(1000);
  expect(notice()).not.toBeNull();
});

it('goes to the other project only when the person says so, and asks first when something is typed', async () => {
  await phone();
  await deskOpens('edit-desk');
  await pass(1000);
  fireEvent.click(screen.getByTestId('mobile-roadmap-fab'));
  type('Half a thought');
  const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
  fireEvent.click(screen.getByRole('button', { name: 'Show edit-desk' }));
  await pass(10);
  expect(ask).toHaveBeenCalledTimes(1);
  expect(reload).not.toHaveBeenCalled();
  type('');
  fireEvent.click(screen.getByRole('button', { name: 'Show edit-desk' }));
  await pass(10);
  expect(ask).toHaveBeenCalledTimes(1);
  expect(reload).toHaveBeenCalledTimes(1);
});

it('says when its project is no longer open on the computer', async () => {
  await phone();
  active = 'edit-desk'; open = new Set(['edit-desk']); // a restart of the server
  await act(async () => { for (const s of [...sockets]) if (s.readyState === 1) s.drop(); });
  await pass(7000);
  expect(notice().textContent).toContain('level-desk is no longer open on the computer, so nothing can be saved here. The computer shows edit-desk.');
  expect(listed()).not.toContain('Edit item');
  expect(screen.getByTestId('mobile-roadmap-fab').disabled).toBe(true);
});

it('a window that changes its own project moves its live channel with it', async () => {
  const seen = [];
  let refresh;
  const Probe = () => { refresh = useWorkspace().refresh; return null; };
  render(<WorkspaceProvider><Probe /></WorkspaceProvider>);
  await pass(10);
  const channel = createReconnectingWS({ url: () => visionWsUrl(), onMessage: (_ev, msg) => { if (msg.type === 'hydrate') seen.push(msg.workspaceId); } });
  await pass(10);
  await deskOpens('edit-desk');
  await act(async () => { await refresh(); });
  await pass(1000);
  expect(seen).toEqual(['level-desk', 'edit-desk']);
  channel.close();
});

it('a channel opened before the project was known does not bring the records of another one', async () => {
  const seen = [];
  const channel = createReconnectingWS({ url: () => visionWsUrl(), onMessage: (_ev, msg) => { if (msg.type === 'hydrate') seen.push(msg.workspaceId); } });
  setWorkspaceId('level-desk');
  open.add('edit-desk');
  sockets[0].project = 'edit-desk';
  await pass(3000);
  expect(seen).toEqual(['level-desk']);
  channel.close();
});

it('the event stream names the project too, and starts again when the page itself goes to another one', async () => {
  const opened = [], closed = [];
  globalThis.EventSource = class { constructor(url) { this.url = url; opened.push(url); } addEventListener() {} close() { closed.push(this.url); } };
  setWorkspaceId('level-desk');
  const stream = createAgentStream({ url: defaultAgentStreamUrl });
  setWorkspaceId('edit-desk');
  expect(opened).toEqual(['/api/agent/proxy/stream?workspaceId=level-desk', '/api/agent/proxy/stream?workspaceId=edit-desk']);
  expect(closed).toEqual(['/api/agent/proxy/stream?workspaceId=level-desk']);
  expect(filesWsUrl()).toMatch(/\/ws\/files\?workspaceId=edit-desk$/);
  stream.close();
  setWorkspaceId('level-desk');
  expect(opened).toHaveLength(2);
});

it('a second window that belongs to one project says the same and offers no way out of it', async () => {
  render(<WorkspaceProvider reload={reload}><ProjectNotice stay /></WorkspaceProvider>);
  await pass(10);
  active = 'edit-desk'; open.add('edit-desk');
  await act(async () => { window.dispatchEvent(new Event('online')); });
  await pass(1000);
  expect(notice().textContent).toBe('The computer now shows edit-desk. This page stays on level-desk, and what you save goes there.');
  expect(screen.queryByRole('button')).toBeNull();
});
