/** Export and Save HTML take what is on the screen, and never a file nobody agreed to replace (F-04, F-05). */
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { fakeCanvas } from './fake-canvas.js';
import GraphView from '../../src/components/vision/GraphView.jsx';
import { DialogProvider } from '../../src/components/ui/DialogProvider.jsx';

const items = [
  { id: 'a', type: 'feature', title: 'Totals', status: 'planned', group: 'reports' },
  { id: 'b', type: 'feature', title: 'Export', status: 'planned', group: 'reports' },
  { id: 'c', type: 'feature', title: 'Reminder', status: 'planned', group: 'mail' },
  { id: 'd', type: 'feature', title: 'Old import', status: 'complete', group: 'reports' },
];
const connections = [{ id: 'l', fromId: 'a', toId: 'b', type: 'blocks' }];
let calls, answers, tab, notes;
const onNote = (e) => notes.push(e.detail.message);
beforeEach(() => {
  fakeCanvas();
  sessionStorage.clear();
  calls = []; notes = []; answers = [];
  tab = { location: {}, close: vi.fn() };
  vi.spyOn(window, 'open').mockReturnValue(tab);
  URL.createObjectURL = vi.fn(() => 'blob:map');
  URL.revokeObjectURL = vi.fn();
  globalThis.fetch = vi.fn(async (url, options) => {
    if (!String(url).includes('export')) return new Response('{"positions":{}}', { status: 200 });
    calls.push({ url: String(url), body: options?.body ? JSON.parse(options.body) : null });
    const [status, body] = answers.shift() ?? [200, '<html></html>'];
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  });
  window.addEventListener('compose:notify', onNote);
});
afterEach(() => { cleanup(); window.removeEventListener('compose:notify', onNote); vi.restoreAllMocks(); });

const show = (props) => render(<DialogProvider><GraphView items={items} connections={connections} {...props} /></DialogProvider>);
const press = async (name) => { await act(async () => { fireEvent.click(screen.getByRole('button', { name })); }); };

it('Export sends the items on the screen and the words for the filter', async () => {
  show({ hiddenGroups: new Set(['mail']) });
  await press('Export');
  expect(calls[0].body.ids).toEqual(['a', 'b']);
  expect(calls[0].body.filter).toBe('Status: Active. Groups: reports');
  await vi.waitFor(() => expect(tab.location.href).toBe('blob:map'));
});

it('the picked item goes with what it is linked to', async () => {
  show({ selectedItemId: 'b' });
  await press('Export picked');
  expect(calls[0].body.ids.sort()).toEqual(['a', 'b']);
  expect(calls[0].body.filter).toContain('Only Export');
});

it('a merged project map is exported from its own project', async () => {
  show({ readOnly: true, exportFrom: '/api/projects/suite/graph/export' });
  await press('Export');
  expect(calls[0].url).toBe('/api/projects/suite/graph/export');
});

it('a refused export closes the empty tab and says why', async () => {
  answers = [[409, { code: 'map_changed', error: 'Some of these items are not in the project any more.' }]];
  show();
  await press('Export');
  await vi.waitFor(() => expect(notes).toEqual(['Some of these items are not in the project any more.']));
  expect(tab.close).toHaveBeenCalled();
});

const there = [409, { code: 'file_exists', file: 'docs/roadmap-graph.html', fileVersion: 'v1', changedAt: '2026-12-25T10:00:00Z' }];
it('Save HTML asks before it replaces a file, and Cancel writes nothing', async () => {
  answers = [there];
  show();
  await press('Save HTML');
  await screen.findByText('Replace the file that is there?');
  await press('Cancel');
  expect(calls).toHaveLength(1);
  expect(notes.at(-1)).toMatch(/Nothing was saved/);

  answers = [there, [200, { ok: true, items: 3, file: 'docs/roadmap-graph.html', revision: 'abcdef0123456789' }]];
  await press('Save HTML');
  await screen.findByText('Replace the file that is there?');
  await press('Replace the file');
  expect(calls.at(-1).body.replace).toBe('v1');
  await vi.waitFor(() => expect(notes.at(-1)).toMatch(/Saved 3 items as docs\/roadmap-graph.html, map version abcdef01/));
});
