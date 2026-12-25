/**
 * roadmap-map-ideas.test.jsx — the map opens a group's single ideas and says what matched nothing (B-MI3).
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import React from 'react';
import RoadmapMapView from '../../src/components/roadmap/RoadmapMapView.jsx';

const node = { id: 'B', level: 'block', title: 'Selling', status: 'PLANNED', parent: null, children: 1, by_status: {}, open_tasks: 0,
  oldest_open: null, flags: {}, drift: 0, open: true, last_changed: null, ideas: { count: null, clusters: 2 } };
const group = (cluster, more) => ({ line: 1, cluster, ideas: null, new: 1, promoted: 0, killed: 0, other: 0, refs: [], unmatched: [], ...more });
const answer = { block: 'B', count: null, workspace: 'shop', clusters: [
  group('Checkout', { ideas: 2, refs: [{ id: 'IDEA-1', title: 'Faster pay page', status: 'DEFERRED' }], unmatched: [{ id: 'IDEA-77', reason: 'No idea with this number is recorded.' }] }),
  group('Gone', { reason: 'Ideas has no group with this name.' }),
] };

beforeEach(() => vi.stubGlobal('fetch', vi.fn(async (url) => {
  const { pathname } = new URL(String(url), 'http://localhost');
  const body = pathname === '/api/roadmap/map/ideas' ? answer
    : { level: 'block', node: null, children: [node], total: 1, offset: 0, limit: 50, next_offset: null, sort: 'file', not_parsed: { count: 0, by_reason: {}, items: [] } };
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
})));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/'); });

it('ideas that could not be read are named in words, the raw text is in the console', async () => {
  const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const served = fetch;
  vi.stubGlobal('fetch', vi.fn((url) => (String(url).includes('/map/ideas')
    ? Promise.resolve(new Response(JSON.stringify({ error: "ENOENT: no such file or directory, open '/x/ideas.json'" }), { status: 500 })) : served(url))));
  const { container } = render(<RoadmapMapView />);
  const button = await waitFor(() => { const el = container.querySelector('[data-ideas-for="B"]'); expect(el).toBeTruthy(); return el; });
  fireEvent.click(button);
  await waitFor(() => expect(container.textContent).toContain('The list of ideas was not found.'));
  expect(container.textContent).not.toContain('ENOENT');
  expect(warned.mock.calls.flat().join(' ')).toContain('ENOENT');
  warned.mockRestore();
});

it('lists each idea as a link to its page, and in words what matched nothing', async () => {
  const { container } = render(<RoadmapMapView />);
  const button = await waitFor(() => { const el = container.querySelector('[data-ideas-for="B"]'); expect(el).toBeTruthy(); return el; });
  expect(button.textContent).toBe('?');
  fireEvent.click(button);
  const link = await waitFor(() => { const el = container.querySelector('[data-map-idea="IDEA-1"]'); expect(el).toBeTruthy(); return el; });
  const to = new URLSearchParams(link.getAttribute('href'));
  expect([to.get('view'), to.get('ideaWorkspace'), to.get('idea')]).toEqual(['ideabox', 'shop', 'IDEA-1']);
  expect(link.textContent).toContain('Faster pay page');
  expect(link.textContent).toContain('deferred');
  const list = container.querySelector('[data-idea-list="B"]');
  expect(list.children.length).toBe(2);
  expect(list.textContent).toContain('IDEA-77No idea with this number is recorded.');
  expect(list.children[1].textContent).toContain('Ideas has no group with this name.');
  expect(list.children[1].textContent).toContain('?');
});
