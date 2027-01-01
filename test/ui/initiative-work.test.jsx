/**
 * initiative-work.test.jsx: Dependencies (Initiatives) keeps "In progress", a verified job and a hold apart.
 * The reading comes from the real loader over a disposable sample project. Only wsFetch and the workspace context are mocked.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const net = vi.hoisted(() => ({ reading: null, ws: { workspace: { id: 'a', root: '/work/alpha' } } }));
vi.mock('../../src/lib/wsFetch.js', () => ({
  wsFetch: async (url) => {
    const body = url === '/api/initiative-paths' ? net.reading : url.startsWith('/api/efforts') ? {
      asOf: '2030-01-01T05:00:00Z', since: null, sources: {}, opening: { text: '', cites: [] }, waiting: [], edges: [], done: [], doneNote: '',
      parked: [], seats: { line: '', bars: [] }, efforts: [],
    } : null;
    return { ok: Boolean(body), status: body ? 200 : 503, json: async () => body ?? {} };
  },
  setWorkspaceId() {}, getWorkspaceId: () => null, setAuthMode() {}, getAuthMode: () => 'local',
}));
vi.mock('../../src/contexts/WorkspaceContext.jsx', () => ({ useWorkspace: () => net.ws, WorkspaceProvider: ({ children }) => children }));

import FirstScreen from '../../src/components/first/FirstScreen.jsx';
import { resetSourceReads } from '../../src/components/first/shared/useSourceReads.js';
import { resetFleetPoller } from '../../src/lib/fleetPoller.js';
import { resetInitiativePaths } from '../../src/overview/useInitiativePaths.js';
import { loadInitiativePaths } from '../../lib/initiative-paths.js';
import { preparePlanProject } from '../helpers/v21-plan-paths-project.js';

let base;
beforeAll(async () => {
  const root = mkdtempSync(join(tmpdir(), 'initiative-work-ui-'));
  try {
    preparePlanProject(root);
    const paths = { targetRoot: root, featuresDir: join(root, 'docs/features'), opsRoot: join(root, 'ops'), stratumRoot: join(root, 'none'), claimsDir: join(root, 'none') };
    base = JSON.parse(JSON.stringify(await loadInitiativePaths({ paths, env: { HOME: root, PATH: process.env.PATH }, log: () => {} })));
  } finally { rmSync(root, { recursive: true, force: true }); }
}, 60_000);

beforeEach(() => {
  resetSourceReads(); resetFleetPoller(); resetInitiativePaths();
  net.reading = { ...structuredClone(base), observedAt: new Date().toISOString() };
});
afterEach(cleanup);

function openAt(url) {
  window.history.replaceState(null, '', url);
  return render(<FirstScreen search={window.location.search} since={null} pollMs={600000} />);
}
const MODE = '/?view=first&tab=plan&initiative=all';

describe('Initiatives: a recorded status is not a running job', () => {
  it('an IN_PROGRESS record with no job reads In progress, never Running', async () => {
    openAt(MODE);
    const row = await screen.findByTestId('initiative-step-EXPORT-STORE-1');
    expect(row.getAttribute('aria-label')).toContain('In progress');
    expect(document.body.textContent).not.toMatch(/\bRunning\b/);
  });

  it('a held unit says Held and where, beside In progress', async () => {
    openAt(MODE);
    const row = await screen.findByTestId('initiative-step-EXPORT-STORE-1');
    expect(row.getAttribute('aria-label')).toContain('In progress');
    expect(row.getAttribute('aria-label')).toContain('Held in the work list');
  });

  it('a checked job, an unchecked one and an old one read differently on the step', async () => {
    const words = { verified: 'Job running now', unavailable: 'Job could not be checked', old: 'Old job result' };
    for (const [check, said] of Object.entries(words)) {
      net.reading.entries['EXPORT-STORE-1'].job = { job: 'store-build', what: 'building the store', state: check === 'old' ? 'done' : 'running', check, started: null, modifiedAt: null, stillOpen: null };
      openAt(MODE);
      const row = await screen.findByTestId('initiative-step-EXPORT-STORE-1');
      expect(row.getAttribute('aria-label')).toContain(said);
      cleanup(); resetInitiativePaths(); resetSourceReads();
    }
  });
});

describe('Initiatives graph: a hold is on the card, the start answer stays', () => {
  const CODE = 'EXPORT-STORE-1';
  /** The card of CODE in the graph, as a person reads it: its words, its text, its start answer and the hold mark. */
  async function cardOf(change) {
    change?.(net.reading.entries[CODE]);
    openAt(MODE);
    await screen.findByTestId('initiative-step-' + CODE);
    fireEvent.click(screen.getByRole('button', { name: 'Graph' }));
    const graph = await screen.findByTestId('initiative-graph');
    const card = graph.querySelector('.canvas [data-focus="node:' + CODE + '"]');
    const read = {
      words: card.getAttribute('aria-label'), text: card.textContent, state: card.className,
      mark: Boolean(card.querySelector('[data-hold]')), legend: graph.querySelector('[data-testid="initiative-graph-holds"]')?.textContent ?? null,
    };
    cleanup(); resetInitiativePaths(); resetSourceReads();
    return read;
  }

  it('a queue hold is named and marked on the card, and changes nothing about starting', async () => {
    const held = await cardOf();
    const free = await cardOf((e) => { e.holds = []; e.holdGap = null; });
    expect(held.words).toContain('Held in the work list');
    expect(held.mark).toBe(true);
    expect(held.legend).toContain('Held');
    expect(held.words.replace('. Held in the work list', '')).toBe(free.words);
    expect([held.state, held.text]).toEqual([free.state, free.text]);
  });

  it('no hold says nothing about holds', async () => {
    const card = await cardOf((e) => { for (const x of Object.values(net.reading.entries)) { x.holds = []; x.holdGap = null; } });
    expect(card.words).not.toMatch(/hold|held/i);
    expect([card.mark, card.legend]).toEqual([false, null]);
  });

  it('a hold that could not be read is unavailable, never marked as held', async () => {
    const card = await cardOf((e) => {
      for (const x of Object.values(net.reading.entries)) x.holds = [];
      e.holdGap = 'The work list could not be read.';
    });
    expect(card.words).toContain('Hold status unavailable');
    expect(card.words).not.toMatch(/\bHeld\b/);
    expect(card.mark).toBe(false);
    expect(card.legend).toBe('Hold status unavailable for 1 step.');
  });

  it('a hold in the graph settings or the record keeps its own name', async () => {
    for (const [from, said] of [['config', 'Held in the graph settings'], ['record', 'Held by its record']]) {
      const card = await cardOf((e) => { e.holds = [{ from, text: 'wait' }]; });
      expect(card.words).toContain(said);
      expect(card.mark).toBe(true);
      net.reading = { ...structuredClone(base), observedAt: new Date().toISOString() };
    }
  });

  it('a possible group stays as it is and names the member that is held', async () => {
    const [a, b] = ['EXPORT-STORE-1', Object.keys(base.entries).find((code) => code !== 'EXPORT-STORE-1')];
    net.reading.together.sets = [[a, b]];
    net.reading.entries[b].holds = []; net.reading.entries[b].holdGap = null;
    openAt(MODE);
    const groups = await screen.findByTestId('initiative-groups');
    expect(groups.querySelector('ul').textContent).toContain(a);
    expect(groups.querySelector('ul').textContent).toContain(b);
    expect(screen.getByTestId('initiative-groups-held').textContent).toContain(a + ': Held in the work list');
    expect(screen.getByTestId('initiative-groups-held').textContent).not.toContain(b);
  });
});
