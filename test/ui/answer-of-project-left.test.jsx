/**
 * COMP-V2-ACCEPTANCE-FIXES-1, point 2: an answer of project A stays an answer about A. The person goes to B while A's
 * answer is still on its way, and the page then shows B's own record, never A's. A save from a screen of A is not made in B.
 * Real store, readers and wsFetch; the server is a stand-in that answers for the project a request names.
 */
import React from 'react';
import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, act, renderHook, waitFor } from '@testing-library/react';

globalThis.WebSocket = class { close() {} send() {} };
const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body, clone() { return this; }, headers: new Headers() });
let asked; // [{ project, method, url, free }]: what reached the server, in order
let held;  // the project whose answers wait
const body = (project, url) => ({ ok: true, id: 'made-in-' + project, project, state: { featureCode: 'F-1', project }, snapshot: { sentence: 'about ' + project },
  matches: [{ id: 'F-' + project, level: 'feature' }], total: 1, path: 'docs/a.md', content: 'text of ' + project, version: project.repeat(64), revision: project, url });
const server = vi.fn((url, opts = {}) => new Promise((resolve) => {
  const project = opts.headers?.['X-Compose-Workspace-Id'] ?? 'none';
  const entry = { project, method: opts.method ?? 'GET', url: String(url), free: (status) => resolve(reply(body(project, String(url)), status)) };
  asked.push(entry);
  if (project !== held) entry.free();
}));

const { wsFetch, setWorkspaceId, getWorkspaceId } = await import('../../src/lib/wsFetch.js');
const { useVisionStore } = await import('../../src/components/vision/useVisionStore.js');
const { fetchRoadmapFind, useRoadmapFind } = await import('../../src/lib/roadmapFind.js');
const { default: DocumentReader } = await import('../../src/components/vision/DocumentReader.jsx');
const store = () => useVisionStore.getState();
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const goToB = () => act(async () => { setWorkspaceId('B'); });
const release = async (status) => { await act(async () => { for (const e of asked.filter((one) => one.project === 'A')) e.free(status); }); await settle(); };
const writes = () => asked.filter((e) => e.method !== 'GET').map((e) => e.project + ' ' + e.url);

beforeEach(() => {
  asked = []; held = 'A';
  vi.stubGlobal('fetch', server);
  HTMLDialogElement.prototype.showModal = function showModal() { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function close() { this.removeAttribute('open'); };
  setWorkspaceId(null); setWorkspaceId('A');
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

for (const [what, url] of [['item', '/api/lifecycle/status?featureCode=F-1'], ['roadmap', '/api/roadmap/map'], ['build', '/api/build/state'],
  ['document', '/api/files/read?path=docs/a.md'], ['search', '/api/roadmap/map/find?q=f']]) {
  it('a late answer of A about the ' + what + ' is not handed to a page of B, which gets the one of B', async () => {
    const got = wsFetch(url).then((r) => r.json());
    await settle();
    await goToB();
    await release();
    expect((await got).project).toBe('B');
    expect(asked.map((e) => e.project)).toEqual(['A', 'B']);
  });
}

it('an answer whose text is still on its way at the switch is an answer of A too', async () => {
  held = null;
  let text;
  vi.stubGlobal('fetch', vi.fn(async (url, opts) => {
    const project = opts.headers['X-Compose-Workspace-Id'];
    const r = reply({ project });
    r.headers = new Headers({ 'content-type': 'application/json' });
    const wait = project === 'A' ? new Promise((resolve) => { text = resolve; }) : null;
    r.json = async () => { await wait; return { project }; };
    r.arrayBuffer = async () => { await wait; return new ArrayBuffer(0); };
    return r;
  }));
  const got = wsFetch('/api/roadmap/map').then((r) => r.json());
  await settle();
  await goToB();
  text();
  expect((await got).project).toBe('B');
});

it('the search box shows the finds of the open project', async () => {
  const { result, rerender } = renderHook(({ project }) => useRoadmapFind('f', { project }), { initialProps: { project: 'A' } });
  await waitFor(() => expect(asked).toHaveLength(1));
  await goToB();
  await release(); // before the page itself is drawn again for B
  expect(result.current.body?.project).not.toBe('A');
  rerender({ project: 'B' });
  await waitFor(() => expect(result.current.body?.project).toBe('B'));
  expect((await fetchRoadmapFind('f')).project).toBe('B');
});

it('the document reader never shows the text of A in B', async () => {
  render(<DocumentReader path="docs/a.md" close={() => {}} />);
  await settle();
  await goToB();
  await release();
  expect(screen.queryByText('text of A')).toBeNull();
  await screen.findByText('text of B');
});

it('something made in A does not come back as a thing of B, and nobody is told that it failed', async () => {
  const made = store().createItem({ type: 'task', title: 'x' });
  await settle();
  await goToB();
  await release();
  const answer = await made;
  expect(answer.id).toBeUndefined(); // App.jsx selects what it gets an id for
  expect(answer.error).toMatch(/project you left/);
  expect(answer.notified).toBe(true);
  expect(writes()).toEqual(['A /api/vision/items']); // once, and in A
});

it('a change that A refused is said, with the project it was for', async () => {
  const made = store().updateItem('i-1', { title: 'x' });
  await settle();
  await goToB();
  await release(409);
  expect((await made).error).toMatch(/project you left did not/);
});

it('a save that names A is not made in B', async () => {
  await goToB();
  await expect(wsFetch('/api/roadmap/reader/command', { method: 'POST', headers: { 'X-Compose-Workspace-Id': 'A' }, body: '{}' })).rejects.toThrow(/Nothing was sent/);
  expect(asked).toEqual([]);
});

it('a read that names a project is asked of that project, whatever the page shows', async () => {
  held = null;
  await goToB();
  expect((await (await wsFetch('/api/work-control', { headers: { 'X-Compose-Workspace-Id': 'A' } })).json()).project).toBe('A');
});

it('a save on its way out keeps its project while the sign-in is renewed', async () => {
  held = null;
  const api = await import('../../src/lib/compose-api.js');
  let renewed;
  const token = vi.spyOn(api, 'getValidAccessToken').mockImplementation(() => new Promise((r) => { renewed = r; }));
  const { setAuthMode } = await import('../../src/lib/wsFetch.js');
  setAuthMode('mobile-paired');
  const sent = wsFetch('/api/vision/items/i-1', { method: 'PATCH', body: '{}' }).catch((error) => error);
  await settle();
  await goToB();
  renewed?.();
  await sent;
  setAuthMode('cockpit'); token.mockRestore();
  expect(writes().filter((w) => w.startsWith('B'))).toEqual([]);
});

it('the switch itself, and a page that has no project yet, get their answer', async () => {
  const switched = wsFetch('/api/project/switch', { method: 'POST', body: '{}' });
  await settle();
  await goToB();
  await release();
  expect((await switched).ok).toBe(true);
  setWorkspaceId(null); held = 'none';
  const first = wsFetch('/api/workspace');
  await settle();
  setWorkspaceId('A');
  asked.at(-1).free();
  expect((await first).ok).toBe(true);
});

it('two tabs: the one that stays in A goes on reading and saving A while the other is in B', async () => {
  held = null;
  vi.resetModules();
  const other = await import('../../src/lib/wsFetch.js'); // a second page: its own modules
  other.setWorkspaceId('A');
  held = 'A';
  const here = wsFetch('/api/roadmap/map').then((r) => r.json());
  const there = other.wsFetch('/api/roadmap/map').then((r) => r.json());
  await settle();
  await goToB();
  await release();
  held = null;
  expect((await there).project).toBe('A');
  expect((await here).project).toBe('B');
  await other.wsFetch('/api/vision/items/i-1', { method: 'PATCH', body: '{}' });
  expect(writes()).toEqual(['A /api/vision/items/i-1']);
  expect([getWorkspaceId(), other.getWorkspaceId()]).toEqual(['B', 'A']);
});
