/**
 * The roadmap shows the status of the record, the panel beside it the status of the item, which can say more ("Review" is in
 * progress in the record). Where the two differ both places say so (report-fix10, point 3). History does not call a removed
 * item unavailable above its own changes (point 1). The real reader over a real record folder.
 */
import React from 'react';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor, cleanup } from '@testing-library/react';
// The store connects while it is imported, before beforeEach. A real socket closes at some later moment and then takes the
// project off the items a test has set.
vi.hoisted(() => { globalThis.WebSocket = class { close() {} }; });
import { projectRoadmap } from '../../lib/roadmap-reader/relationships.js';
import RoadmapReader from '../../src/components/roadmap/reader/RoadmapReader.jsx';
import ItemDetailPanel from '../../src/components/vision/ItemDetailPanel.jsx';
import { DialogProvider } from '../../src/components/ui/DialogProvider.jsx';
import { useVisionStore } from '../../src/components/vision/useVisionStore.js';

const item = (code, status) => ({ id: 'i-' + code, title: code, type: 'feature', status, phase: 'vision', lifecycle: { featureCode: code } });
let data, recordStatus;
beforeAll(() => {
  const root = mkdtempSync(join(tmpdir(), 'compose-two-statuses-'));
  try {
    for (const [code, status] of [['ED-1', 'IN_PROGRESS'], ['ED-2', 'IN_PROGRESS'], ['ED-3', 'PLANNED'], ['ED-4', 'PARTIAL'], ['ED-5', 'PLANNED']]) {
      const dir = join(root, 'docs/features', code);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'feature.json'), JSON.stringify({ code, description: 'Work ' + code, status }));
    }
    // Load the server module in Node so the schema resolves relative to its file URL.
    const read = "import { capture } from './lib/roadmap-reader/snapshot.js'; console.log(JSON.stringify(capture(process.argv[1]).data))";
    data = projectRoadmap(JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', read, root], { encoding: 'utf8' })));
  } finally { rmSync(root, { recursive: true, force: true }); }
});
const reply = (status, json) => new Response(JSON.stringify(json), { status });
beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  localStorage.clear();
  sessionStorage.clear();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('WebSocket', class { close() {} });
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    const path = new URL(String(url), 'http://localhost').pathname;
    if (path === '/api/roadmap/reader') return reply(200, data);
    if (path.startsWith('/api/vision/items/')) return reply(200, { version: null, recordStatus });
    return reply(404, { error: 'none' });
  }));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/'); });

const T = { timeout: 5000 };
async function reader(address, items, snapshotWorkspace = 'ws-a') {
  window.history.replaceState(null, '', '/?rm=ws-a&' + address);
  useVisionStore.setState({ items, connections: [], connected: true, snapshotWorkspace });
  render(<DialogProvider><RoadmapReader workspace="ws-a" /></DialogProvider>);
  await screen.findByLabelText('Roadmap reader', {}, T);
  await act(async () => {});
}
const said = (code) => document.querySelector('.rr-record[data-rm="' + code + '"] .rr-status').textContent;

describe('the list of the roadmap', () => {
  const ITEMS = [item('ED-1', 'review'), item('ED-2', 'in_progress'), item('ED-3', 'planned'), item('ED-4', 'in_progress')];
  it('says what the item says where that is another word, and nothing more where it is the same', async () => {
    await reader('rm_tab=list', ITEMS);
    await waitFor(() => expect(said('ED-1')).toBe('In progress · its item says Review'), T);
    expect(said('ED-2')).toBe('In progress');
    expect(said('ED-3')).toBe('Not started');
    expect(said('ED-4')).toBe('Partial · its item says In progress');
  });
  it('a failed, turned down or running build is never "Not started", in the row, the filter and without a reload (fix 22)', async () => {
    await reader('rm_tab=list', [...ITEMS, item('ED-5', 'blocked')]);
    await waitFor(() => expect(said('ED-5')).toBe('Blocked'), T);
    const words = () => [...document.querySelectorAll('.rr option')].map((option) => option.textContent);
    expect(words()).toContain('Blocked');
    for (const [status, word] of [['in_progress', 'In progress'], ['killed', 'Killed'], ['planned', 'Not started']]) {
      act(() => useVisionStore.setState({ items: [...ITEMS, item('ED-5', status)] }));
      await waitFor(() => expect(said('ED-5')).toBe(word), T);
    }
    cleanup();
    await reader('rm_tab=list&rm_status=PLANNED', [...ITEMS, item('ED-5', 'killed')]);
    await waitFor(() => expect(document.querySelector('.rr-record[data-rm="ED-5"]')).toBeNull(), T);
    expect(said('ED-3')).toBe('Not started');
  });
  it('never takes the word of an item of another project', async () => {
    await reader('rm_tab=list', ITEMS, 'ws-b');
    await waitFor(() => expect(said('ED-1')).toBe('In progress'), T);
  });
});

describe('the page of an item whose record changed since the roadmap was read (fix 24, C9-G10-6)', () => {
  const page = () => document.querySelector('.rr-inspect').textContent;
  it('says what the record says now and offers the reload, a typed text stays', async () => {
    recordStatus = 'IN_PROGRESS';
    const running = { ...item('ED-2', 'in_progress'), updatedAt: '1' };
    await reader('rm_tab=list&rm_item=ED-2', [running]);
    await waitFor(() => expect(page()).toContain('ED-2'), T);
    expect(page()).not.toContain('The record says');
    recordStatus = 'COMPLETE';
    act(() => useVisionStore.setState({ items: [{ ...running, status: 'complete', updatedAt: '2' }] }));
    await waitFor(() => expect(page()).toContain('The record says Complete now'), T);
    const reads = () => fetch.mock.calls.filter(([url]) => new URL(String(url), 'http://localhost').pathname === '/api/roadmap/reader').length;
    expect(reads()).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: 'Reload the roadmap' }));
    await waitFor(() => expect(reads()).toBe(2), T);
  });
  it('the old pair "Roadmap ... · Record ..." does not stand beside it', async () => {
    const kept = data;
    data = { ...data, features: data.features.map((row) => (row.id === 'ED-2'
      ? { ...row, status: 'PLANNED', statusNote: 'Roadmap: PLANNED · Record: IN_PROGRESS', recordStatus: 'IN_PROGRESS' } : row)) };
    try {
      recordStatus = 'IN_PROGRESS';
      const running = { ...item('ED-2', 'in_progress'), updatedAt: '1' };
      await reader('rm_tab=list&rm_item=ED-2', [running]);
      await waitFor(() => expect(page()).toContain('Record: IN_PROGRESS'), T);
      recordStatus = 'COMPLETE';
      act(() => useVisionStore.setState({ items: [{ ...running, status: 'complete', updatedAt: '2' }] }));
      await waitFor(() => expect(page()).toContain('The record says Complete now'), T);
      expect(page()).not.toContain('Record: IN_PROGRESS');
    } finally { data = kept; }
  });
});

describe('the panel of the item', () => {
  const noop = () => {};
  const open = async (shown, status) => {
    recordStatus = status;
    render(<DialogProvider><ItemDetailPanel item={shown} items={[]} connections={[]} gates={[]} onUpdate={noop} onDelete={noop} onCreateConnection={noop}
      onDeleteConnection={noop} onSelect={noop} onClose={noop} onPressureTest={noop} onResolveGate={noop} /></DialogProvider>);
    await waitFor(() => expect(screen.getByTestId('item-detail-record').textContent).not.toContain('is being read'));
  };
  const note = () => screen.queryByTestId('status-in-roadmap')?.textContent ?? '';
  const word = () => { const menu = screen.getByLabelText('Status'); return menu.options[menu.selectedIndex].textContent; };

  it('uses the words of the roadmap and says there what the roadmap says', async () => {
    await open(item('ED-1', 'review'), 'IN_PROGRESS');
    expect(word()).toBe('Review');
    expect(note()).toBe('The roadmap says In progress');
  });
  it('one answer in both places needs no remark', async () => {
    await open(item('ED-3', 'planned'), 'PLANNED');
    expect(word()).toBe('Not started');
    expect(note()).toBe('');
  });
  it('a build that failed or was turned down is not contradicted by "Not started" (fix 22)', async () => {
    await open(item('ED-5', 'blocked'), 'PLANNED');
    expect(word()).toBe('Blocked');
    expect(note()).toBe('');
  });
  it('an item that is planned again says that its last build was turned down, for this project and the newest build only (fix 24)', async () => {
    const build = (status, featureCode = 'ED-5') => ({ featureCode, status, flowId: status + featureCode });
    const line = () => screen.queryByTestId('last-build-turned-down')?.textContent ?? '';
    const show = async (status, buildHistory, buildHistoryWorkspace = 'ws-a') => {
      cleanup();
      useVisionStore.setState({ buildHistory, buildHistoryWorkspace, snapshotWorkspace: 'ws-a' });
      await open(item('ED-5', status), 'PLANNED');
    };
    await show('planned', [build('complete', 'ED-1'), build('killed'), build('failed')]);
    expect(word()).toBe('Not started');
    expect(line()).toBe('The last build was turned down');
    await show('in_progress', [build('killed')]);
    expect(line()).toBe('');
    await show('planned', [build('failed'), build('killed')]);
    expect(line()).toBe('');
    await show('planned', [build('killed')], 'ws-b');
    expect(line()).toBe('');
  });
  it('a record that could not be read is not guessed', async () => {
    await open(item('ED-1', 'review'), null);
    expect(note()).toBe('');
  });
});

describe('an address that names an item the roadmap does not have', () => {
  it('History leaves the word to its own answer, the list says that it is not there', async () => {
    await reader('rm_tab=history&rm_item=HD-5&rm_feature=HD-5', []);
    expect(document.querySelector('[data-rm="history"]').getAttribute('aria-current')).toBeTruthy();
    expect(document.body.textContent).not.toContain('unavailable in this snapshot');
    cleanup();
    await reader('rm_tab=list&rm_item=HD-5', []);
    expect(screen.getByRole('alert').textContent).toContain('HD-5');
  });
});
