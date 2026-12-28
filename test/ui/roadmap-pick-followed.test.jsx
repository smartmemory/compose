/**
 * A pick in the roadmap's Graph or Map is the shell's pick, as one in List is (A13 E-11): the chip and List follow it, the
 * roadmap follows a pick made in List, and a clear in one place clears the others. The real reader over a real record folder.
 */
import React from 'react';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor, cleanup } from '@testing-library/react';
import { projectRoadmap } from '../../lib/roadmap-reader/relationships.js';
import { WorkspaceProvider } from '../../src/contexts/WorkspaceContext.jsx';
import { useVisionStore } from '../../src/components/vision/useVisionStore.js';

const ITEMS = [
  { id: 'i-1', title: 'First record', type: 'feature', status: 'planned', phase: 'vision', featureCode: 'RD-1' },
  { id: 'i-3', title: 'Third record', type: 'feature', status: 'planned', phase: 'vision', featureCode: 'RD-3' },
];
let data;
beforeAll(() => {
  const root = mkdtempSync(join(tmpdir(), 'compose-pick-followed-'));
  try {
    for (const [code, description, needs] of [['RD-1', 'First record', 'RD-2'], ['RD-2', 'Second record', 'RD-3'], ['RD-3', 'Third record', null]]) {
      const dir = join(root, 'docs/features', code);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'feature.json'), JSON.stringify({ code, description, status: 'PLANNED', links: needs ? [{ kind: 'depends_on', to_code: needs }] : [] }));
    }
    // Load the server module in Node so the schema resolves relative to its file URL.
    const read = "import { capture } from './lib/roadmap-reader/snapshot.js'; console.log(JSON.stringify(capture(process.argv[1]).data))";
    data = projectRoadmap(JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', read, root], { encoding: 'utf8' })));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

const reply = (status, json) => ({ ok: status < 400, status, json: async () => json, text: async () => JSON.stringify(json), clone() { return this; }, headers: { get: () => null } });
beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  localStorage.clear();
  sessionStorage.clear();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    const u = new URL(String(url), 'http://localhost');
    if (u.pathname === '/api/roadmap/reader') return reply(200, data);
    if (u.pathname === '/api/roadmap/map/names') return reply(200, { names: ['RD-1', 'RD-2', 'RD-3'] });
    if (u.pathname === '/api/workspace') return reply(200, { id: 'ws-a', root: '/home/me/desk' });
    if (u.pathname.startsWith('/api/roadmap/')) return reply(404, { error: 'none' });
    return reply(200, {});
  }));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/'); });

const T = { timeout: 5000 };
const chip = () => screen.queryByTestId('selected-chip')?.textContent ?? '';
const at = (name) => new URLSearchParams(window.location.search).get(name);
const node = (id) => document.querySelector('[data-rm="net-' + id + '"]');
const row = (id) => document.querySelector('[data-item-id="' + id + '"]');
const click = async (el) => { await act(async () => { fireEvent.click(el); }); await act(async () => {}); };
const tab = (view) => click(screen.getByTestId('sub-tab-' + view));

// From Graph or Map, List opens on the roadmap's records (lib/url-state.js recordsList); the tracker's rows are one click on.
async function trackerList() {
  await tab('tree');
  await click(await screen.findByRole('button', { name: 'Tracker list' }, T));
}

async function app(address) {
  window.history.replaceState(null, '', address);
  const { default: App } = await import('../../src/App.jsx');
  render(<WorkspaceProvider><App /></WorkspaceProvider>);
  await screen.findByTestId('room-name', {}, T);
  await act(async () => { useVisionStore.setState({ items: ITEMS, connections: [], connected: true, snapshotWorkspace: 'ws-a' }); });
}

describe('a pick in the roadmap', () => {
  it('in Graph: the chip and List follow; a clear on the chip clears the roadmap too', async () => {
    await app('/?view=graph');
    await waitFor(() => expect(node('RD-1')).not.toBeNull(), T);
    expect(chip()).toBe('');
    await click(node('RD-1'));
    expect(at('rm_item')).toBe('RD-1');
    await waitFor(() => expect(chip()).toContain('RD-1'));
    await tab('tree');
    await waitFor(() => expect(document.querySelector('button[data-rm="RD-1"]')?.getAttribute('aria-pressed')).toBe('true'), T); // the records list
    expect(at('rm_item')).toBe('RD-1');
    await click(screen.getByRole('button', { name: 'Tracker list' }));
    await waitFor(() => expect(row('i-1')?.getAttribute('aria-current')).toBe('true'), T);
    expect(row('i-3').getAttribute('aria-current')).toBeNull();
    await tab('graph');
    await waitFor(() => expect(node('RD-1')?.getAttribute('aria-pressed')).toBe('true'), T);
    await click(screen.getByRole('button', { name: 'Clear selection' }));
    await waitFor(() => expect(chip()).toBe(''));
    await waitFor(() => expect(node('RD-1').getAttribute('aria-pressed')).not.toBe('true'));
    expect(at('rm_item')).toBeNull();
  }, 60000);

  it('in List: the roadmap follows; closing the detail there clears the chip and List', async () => {
    await app('/?view=tree');
    await waitFor(() => expect(row('i-3')).not.toBeNull(), T);
    await click(row('i-3'));
    expect(chip()).toContain('RD-3');
    await tab('graph');
    await waitFor(() => expect(node('RD-3')?.getAttribute('aria-pressed')).toBe('true'), T);
    await click(screen.getByRole('button', { name: 'Close detail' }));
    await waitFor(() => expect(chip()).toBe(''));
    await trackerList();
    await waitFor(() => expect(row('i-3')).not.toBeNull(), T);
    expect(row('i-3').getAttribute('aria-current')).toBeNull();
  }, 60000);

  it('of a record that only the roadmap holds: the chip names it, and the clear works', async () => {
    await app('/?view=graph');
    await waitFor(() => expect(node('RD-2')).not.toBeNull(), T);
    await click(node('RD-1'));
    await waitFor(() => expect(chip()).toContain('RD-1'));
    await click(node('RD-2'));
    await waitFor(() => expect(chip()).toContain('RD-2'));
    expect(chip()).not.toContain('RD-1');
    await click(screen.getByRole('button', { name: 'Clear selection' }));
    await waitFor(() => expect(chip()).toBe(''));
    expect(at('rm_item')).toBeNull();
  }, 60000);

  it('counts of two different things each say what they count (A13 E-9)', async () => {
    await app('/?view=tree');
    await waitFor(() => expect(screen.getByTestId('list-count').textContent).toBe('2 tracked'), T);
    await click(screen.getByRole('button', { name: 'Roadmap records' }));
    await screen.findByText('3 of 3 roadmap records', {}, T);
  }, 60000);

  it('in an address that names a record: the chip shows it from the start', async () => {
    await app('/?view=roadmap-map&rm=ws-a&rm_tab=list&rm_item=RD-3');
    await waitFor(() => expect(chip()).toContain('RD-3'), T);
    expect(at('rm_item')).toBe('RD-3');
  }, 60000);
});
