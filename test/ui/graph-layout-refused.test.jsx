/** A card whose new place was not saved goes back and the page says so; the save names the map on the screen (F-03, F-06). */
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { fakeCanvas } from './fake-canvas.js';
import GraphView from '../../src/components/vision/GraphView.jsx';
import { DialogProvider } from '../../src/components/ui/DialogProvider.jsx';
import { useVisionStore } from '../../src/components/vision/useVisionStore.js';
import { graphVersion } from '../../lib/graph-version.js';

const items = [{ id: 'a', title: 'Totals', status: 'planned', group: 'g' }, { id: 'b', title: 'Export', status: 'planned', group: 'g' }];
const PLACES = { a: { x: 0, y: 0 }, b: { x: 400, y: 0 } };
let saves, answers, notes;
const onNote = (e) => notes.push(e.detail.message);
beforeEach(() => {
  fakeCanvas();
  sessionStorage.clear();
  saves = []; answers = []; notes = [];
  globalThis.fetch = vi.fn(async (url, options) => {
    if (options?.method !== 'POST') return new Response(JSON.stringify({ positions: PLACES, project: 'here', version: null, madeFor: null }));
    saves.push(JSON.parse(options.body));
    const [status, body] = answers.shift() ?? [200, { ok: true, positions: {}, madeFor: null }];
    return new Response(JSON.stringify(body), { status });
  });
  window.addEventListener('compose:notify', onNote);
});
afterEach(() => { cleanup(); window.removeEventListener('compose:notify', onNote); vi.restoreAllMocks(); });

async function map(props) {
  const { container } = render(<DialogProvider><GraphView items={items} connections={[]} {...props} /></DialogProvider>);
  const graph = () => [...container.querySelectorAll('div')].find((el) => el._cyreg?.cy)?._cyreg.cy;
  await waitFor(() => expect(graph()?.$id('b').position('x')).toBe(400));
  await act(async () => {});
  return graph;
}
const move = async (graph, id, to) => {
  await act(async () => { const n = graph().$id(id); n.emit('grab'); n.position(to); n.emit('dragfree'); });
};

it('a refused move goes back to where the card was and says why', async () => {
  const graph = await map();
  const from = { ...graph().$id('b').position() };
  answers = [[409, { code: 'map_changed', error: 'The map has changed since it was drawn here.' }]];
  await move(graph, 'b', { x: 900, y: 700 });
  await waitFor(() => expect(notes).toHaveLength(1), { timeout: 3000 });
  expect(notes[0]).toBe('The move was not saved, so the card is back where it was. The map has changed since it was drawn here.');
  expect(graph().$id('b').position()).toEqual(from);
  await move(graph, 'b', { x: 500, y: 300 });
  await waitFor(() => expect(saves).toHaveLength(2), { timeout: 3000 });
  await act(async () => {});
  expect(graph().$id('b').position()).toEqual({ x: 500, y: 300 });
  expect(notes).toHaveLength(1);
});

it('a failure without a reason is told in plain words', async () => {
  const graph = await map();
  answers = [[500, { error: 'failed to persist layout' }]];
  await move(graph, 'b', { x: 900, y: 700 });
  await waitFor(() => expect(notes[0]).toMatch(/back where it was.*Try again in a moment/), { timeout: 3000 });
  expect(notes[0]).not.toContain('persist');
});

it('the save names the whole map, also where only a part of it is shown', async () => {
  const wholeMap = { items: [...items, { id: 'c', title: 'Mail', status: 'planned' }], connections: [] };
  const graph = await map({ wholeMap });
  await move(graph, 'b', { x: 500, y: 300 });
  await waitFor(() => expect(saves).toHaveLength(1), { timeout: 3000 });
  expect(saves[0].version).toBe(graphVersion(wholeMap));
  expect(saves[0].arranged).toBe(true);
});

it('a refused group change is said on the page and the item keeps its group', async () => {
  useVisionStore.setState({ items });
  globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ error: 'no' }), { status: 500 }));
  await act(async () => { await useVisionStore.getState().updateItem('a', { group: 'h' }, { group: 'g' }); });
  expect(notes).toHaveLength(1);
  expect(useVisionStore.getState().items.find((i) => i.id === 'a').group).toBe('g');
});
