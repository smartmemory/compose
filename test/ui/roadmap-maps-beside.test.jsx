/**
 * COMP-ROOM-ROADMAP, box PROJECT-3: two or more dependency maps stand beside each other, opening an item or a link changes only
 * the map it is in, that map has its own way back, and the address keeps them. No server, no live store.
 */
import React, { useState } from 'react';
import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import { PortfolioNetwork } from '../../src/components/roadmap/reader/PortfolioNetwork.jsx';
import { combinedIndex } from '../../src/components/roadmap/reader/shortlist.js';
import { MOST_MAPS, readMaps } from '../../src/components/roadmap/reader/mapCards.js';

const item = (id, title, depends_on = []) => ({ id, title, status: 'PLANNED', depends_on });
const suite = { id: 'suite', links: [{ code: 'AUTH', workspace: 'web' }],
  rows: [item('SHIP', 'Publish release', ['AUTH', 'NOTES']), item('NOTES', 'Release notes'), item('TOUR', 'Guided tour', ['SHIP'])] };
const web = { id: 'web', links: [], rows: [item('AUTH', 'Web sign-in', ['KEYS']), item('KEYS', 'Key rotation')] };
const family = { workspaces: [suite, web] };
const graph = combinedIndex(family);

let route, opened, steps;
beforeEach(() => { opened = []; steps = []; globalThis.ResizeObserver ??= class { observe() {} disconnect() {} };
  Element.prototype.scrollIntoView ??= () => {}; });
afterEach(cleanup);

function Host({ start }) {
  const [state, set] = useState(start);
  route = state;
  const go = (change) => { steps.push(change); set(r => ({ ...r, ...change })); };
  const current = family.workspaces.find(w => w.id === (state.branch || 'suite'));
  const open = (branch, record) => { opened.push(branch + '/' + record); go({ branch, record }); };
  return <PortfolioNetwork {...{ family, graph, open, route: state, go, current }} record={current.rows.find(r => r.id === state.record)} />;
}
const map = (n) => screen.getByRole('region', { name: 'Map ' + n });
const nodes = (n) => [...map(n).querySelectorAll('.net-node')].map(el => el.dataset.rm.slice(4)).sort();
const press = (n, name) => fireEvent.click(within(map(n)).getByRole('button', { name }));
const node = (n, id) => map(n).querySelector('[data-rm="net-' + id + '"]');
const start = () => {
  render(<Host start={{ topology: 'direct', record: 'SHIP' }} />);
  fireEvent.click(screen.getByRole('button', { name: 'Open a map beside' }));
};

it('opens a second map beside the first, and following a link changes only its own map', () => {
  start();
  const first = nodes(1);
  expect(first).toEqual(['suite / NOTES', 'suite / SHIP', 'suite / TOUR', 'web / AUTH']);
  expect(map(2).textContent).toContain('from map 1');
  expect(node(2, 'web / AUTH').textContent).toContain('Web sign-in'); // readable however narrow the card is
  const row = within(map(2)).getByRole('group', { name: 'suite / SHIP depends on web / AUTH', hidden: true });
  fireEvent.click(row.querySelectorAll('button')[1]);
  expect(nodes(2)).toEqual(['suite / SHIP', 'web / AUTH', 'web / KEYS']);
  expect(nodes(1)).toEqual(first);
  expect(opened).toEqual([]);
  press(2, 'Prerequisites');
  expect(nodes(2)).toEqual(['web / AUTH', 'web / KEYS']);
  expect(nodes(1)).toEqual(first);
  press(2, 'Back in this map');
  press(2, 'Back in this map');
  expect(nodes(2)).toEqual(first);
  expect(within(map(2)).queryByRole('button', { name: 'Back in this map' })).toBeNull();
  fireEvent.click(node(1, 'web / AUTH'));
  expect(nodes(1)).toEqual(['suite / SHIP', 'web / AUTH', 'web / KEYS']);
  expect(nodes(2)).toEqual(first);
});

it('the address alone brings all maps back, and opening a record leaves them', () => {
  start();
  fireEvent.click(node(2, 'suite / TOUR'));
  const [one, two] = [nodes(1), nodes(2)];
  const kept = { ...route };
  cleanup();
  render(<Host start={kept} />);
  expect([nodes(1), nodes(2)]).toEqual([one, two]);
  press(2, 'Open record');
  expect(opened).toEqual(['suite/TOUR']);
  expect([nodes(1), nodes(2)]).toEqual([one, two]);
});

it('each map finds its own rows, and arrow keys move only inside it', () => {
  start();
  const find = within(map(2)).getByRole('searchbox', { name: 'Find in map 2' });
  fireEvent.change(find, { target: { value: 'sign-in' } });
  expect(within(map(2)).getByRole('group', { name: 'Matches in map 2' }).textContent).toContain('1 match');
  expect(within(map(2)).getAllByText(/depends on/, { selector: '.net-link-row span', ignore: false })).toHaveLength(1);
  expect(within(map(1)).getByRole('searchbox', { name: 'Find in map 1' }).value).toBe('');
  node(2, 'suite / SHIP').focus();
  fireEvent.keyDown(document.activeElement, { key: 'ArrowRight' });
  expect(map(2).contains(document.activeElement)).toBe(true);
  expect(document.activeElement).not.toBe(node(2, 'suite / SHIP'));
});

it('closing leaves the others, and the last one is the ordinary map again', () => {
  start();
  press(2, 'Open a map beside');
  expect(map(3).textContent).toContain('from map 2');
  press(1, 'Close map 1');
  expect(screen.queryByRole('region', { name: 'Map 1' })).toBeNull();
  press(3, 'Only this map');
  expect(screen.queryByRole('region', { name: 'Map 2' })).toBeNull();
  press(3, 'Show all maps');
  fireEvent.click(node(2, 'web / AUTH'));
  press(3, 'Close map 3');
  expect(route).toMatchObject({ maps: '', topology: 'direct', branch: 'web', record: 'AUTH' });
  expect(document.querySelectorAll('.net-node')).toHaveLength(3);
});

it('stops at its limit and says so, and an address it cannot read shows one map', () => {
  start();
  for (let n = 2; n < MOST_MAPS; n++) press(n, 'Open a map beside');
  expect(screen.getAllByText(MOST_MAPS + ' maps are open. Close one first.')).toHaveLength(MOST_MAPS);
  expect(within(map(1)).getByRole('button', { name: 'Open a map beside' }).disabled).toBe(true);
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  expect(readMaps('[[1,')).toEqual([]);
  expect(warn).toHaveBeenCalledOnce();
  warn.mockRestore();
});
