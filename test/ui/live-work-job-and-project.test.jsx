// A08 F8: the record beside a block of Live work said "Unassigned" about a unit linked in this workspace's own roadmap, and
// "state not recorded" about a job the Fleet list on the same page showed as alive.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';

const net = vi.hoisted(() => ({ jobs: [] }));
vi.mock('../../src/lib/wsFetch.js', () => ({
  wsFetch: async () => ({
    ok: true, status: 200,
    json: async () => ({ asOf: new Date().toISOString(), sources: { sm_status: { value: { jobs: { value: net.jobs } }, error: null, asOf: new Date().toISOString() } } }),
  }),
}));
const { UnitRecordView } = await import('../../src/components/cockpit/ops/looks/UnitRecord.jsx');
const { resetFleetPoller } = await import('../../src/lib/fleetPoller.js');
const { buildLookData, itemsFor, projectsFrom, UNASSIGNED } = await import('../../src/components/cockpit/ops/lookData.js');

const NOW = Date.parse('2026-12-01T17:20:00+08:00');
const INDEX = { asOf: '2026-12-01T09:20:00Z', units: [
  { id: 'SHOP-1', lane: 'launches', title: 'Linked', state: 'author', dispatchedAt: '2026-12-01T14:00:00+08:00' },
  { id: 'SHOP-2', lane: 'launches', title: 'Not linked', state: 'author', dispatchedAt: '2026-12-01T14:00:00+08:00' },
  { id: 'SHOP-3', lane: 'forge', title: 'Linked, on a lane another project names', state: 'author', dispatchedAt: '2026-12-01T14:00:00+08:00' },
] };
const MODEL = { configured: true, laneIndex: { forge: { project: 'forge', label: 'Forge', modules: [] } },
  projects: [{ name: 'shop', label: 'Shop', root: '/work/shop' }, { name: 'forge', label: 'Forge', root: '/work/forge' }] };
const byId = (root) => Object.fromEntries(itemsFor(buildLookData(INDEX, {
  roadmapCodes: ['SHOP-1', 'SHOP-3'], projects: projectsFrom({ model: MODEL, error: null }, root), now: NOW, offsetMin: 480,
}), '2026-12-01').map((i) => [i.id, i.project]));

describe('the project of a unit on a lane no project names (A08 F8)', () => {
  it('is the project of this workspace when its roadmap has the unit, and Unassigned when it does not', () => {
    expect(byId('/work/shop')).toEqual({ 'SHOP-1': 'Shop', 'SHOP-2': UNASSIGNED, 'SHOP-3': 'Forge' });
  });
  it('is not guessed when the workspace belongs to no project', () => {
    expect(byId('/elsewhere')['SHOP-1']).toBe(UNASSIGNED);
    expect(byId(null)['SHOP-1']).toBe(UNASSIGNED);
  });
});

describe('a job whose folder records no state (A08 F8)', () => {
  beforeEach(() => resetFleetPoller());
  afterEach(() => cleanup());
  const RECORD = { id: 'SHOP-1', lane: 'launches', step: 'author', stampRow: true, why: { text: 'being written', since: null, source: null }, waitsOn: [],
    verdicts: { review: { count: 0, line: null, file: null, withoutVerdict: [] }, report: { count: 0, line: null, file: null, withoutVerdict: [] } },
    events: [], job: { label: 'shop-job', startedAt: NOW, status: 'state not recorded' }, jobCount: 1, wave: null, files: [], sources: {} };
  const job = () => screen.getByTestId('unit-record-job').textContent;

  it('says running when the Fleet list says it is alive', async () => {
    net.jobs = [{ id: 'shop-job', alive: true }];
    render(<UnitRecordView record={RECORD} offsetMin={480} />);
    await waitFor(() => expect(job()).toContain('shop-job running'));
  });
  it('says it no longer runs when the Fleet list says so', async () => {
    net.jobs = [{ id: 'shop-job', alive: false }];
    render(<UnitRecordView record={RECORD} offsetMin={480} />);
    await waitFor(() => expect(job()).toContain('no longer running, end not recorded'));
  });
  it('stays "state not recorded" when the Fleet list does not know it', async () => {
    net.jobs = [{ id: 'other', alive: true }];
    render(<UnitRecordView record={RECORD} offsetMin={480} />);
    await new Promise((r) => setTimeout(r, 30));
    expect(job()).toContain('shop-job state not recorded');
  });
});
