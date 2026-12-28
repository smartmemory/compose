/**
 * COMP-V2-ACCEPTANCE-FIXES-1, A13-F10: Find work shows the chosen project's units and roadmap rows only, also when an answer
 * for the project before arrives late, and names every source that could not be read beside the hits it does have.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import CommandPalette from '../../src/components/vision/shared/CommandPalette.jsx';
import { useVisionStore } from '../../src/components/vision/useVisionStore.js';
import { buildLiveRecords, liveRecordsConfig } from '../../lib/roadmap-live-records.js';
import { resetUnitIndex } from '../../src/lib/useUnitIndex.js';

const UNITS = [{ id: 'SEAM-1', lane: 'ops', title: 'The seam' }, { id: 'SEAM-2', lane: 'forge', title: 'Another seam' }];
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
let units;
let find;

beforeEach(() => {
  resetUnitIndex();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  useVisionStore.setState({ items: [{ id: 'i1', title: 'Seam item', type: 'feature', status: 'planned' }], gates: [], sessions: [] });
  units = () => json({ units: UNITS, projectLanes: ['ops'], glossary: {} });
  find = () => json({ q: 'seam', total: 0, more: 0, matches: [] });
  vi.stubGlobal('fetch', vi.fn(async (url) => (String(url).includes('/api/units/index') ? units() : String(url).includes('/map/find') ? find() : json({}))));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const palette = (id) => <CommandPalette open workspaceId={id} onClose={() => {}} />;
const type = (text) => fireEvent.change(screen.getByLabelText('Search Compose'), { target: { value: text } });
const tick = (ms = 0) => act(() => new Promise((r) => { setTimeout(r, ms); }));

it('lists the units of the chosen project, not those of other lanes', async () => {
  render(palette('atlas'));
  type('seam');
  await waitFor(() => expect(screen.getByText('SEAM-1')).toBeTruthy());
  expect(screen.queryByText('SEAM-2')).toBeNull();
  expect(screen.queryByText('All lanes')).toBeNull();
});

it('at another project the units before are gone at once, and a late answer for them never shows', async () => {
  const { rerender } = render(palette('atlas'));
  type('seam');
  await waitFor(() => expect(screen.getByText('SEAM-1')).toBeTruthy());
  let answer;
  units = () => new Promise((r) => { answer = r; });
  rerender(palette('beacon'));
  expect(screen.queryByText('SEAM-1')).toBeNull();
  await waitFor(() => expect(answer).toBeTruthy());
  const lateForBeacon = answer;
  units = () => json({ units: UNITS, projectLanes: [], glossary: {} });
  rerender(palette('cove'));
  await tick();
  await act(async () => { lateForBeacon(json({ units: UNITS, projectLanes: ['ops'], glossary: {} })); });
  await tick();
  expect(screen.queryByText('SEAM-1')).toBeNull();
});

it('names a roadmap that could not be searched, beside the hits there are', async () => {
  find = () => json({ error: 'records /private/x unreadable' }, 503);
  render(palette('atlas'));
  type('seam');
  await waitFor(() => expect(screen.getByTestId('palette-unread').textContent).toMatch(/roadmap could not be searched/));
  expect(screen.getByText('Seam item')).toBeTruthy();
  expect(document.body.textContent).not.toMatch(/private/);
});

it('says why the roadmap could not be searched when the server gives a reason for a person (C5-A12-4)', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'find-table-'));
  try {
    mkdirSync(join(folder, '.compose'));
    writeFileSync(join(folder, '.compose/compose.json'), JSON.stringify({ paths: { roadmap: 'ROADMAP.md' } }));
    const source = join(folder, 'ROADMAP.md');
    writeFileSync(source, '# Roadmap\n\n## Phase 1\n\n| # | Feature | Description | Status |\n|---|---|---|---|\n| 1 | TBL-ONE-1 | First | PLANNED |\n');
    let reason;
    try { buildLiveRecords(liveRecordsConfig(folder, { warn: () => {} }), { warn: () => {} }); } catch (error) { reason = error.message; }
    expect(reason).toMatch(/table-format roadmap/);
    find = () => json({ error: reason }, 422);
    render(palette('atlas'));
    type('seam');
    await waitFor(() => expect(screen.getByTestId('palette-unread').textContent).toMatch(/could not be searched.*items of this roadmap stand in tables/));
    expect(document.body.textContent).not.toMatch(/ROADMAP\.md|find-table-/);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

it('names the failed source of this project, and says nothing of another project\'s', async () => {
  const coverage = { ops: { error: 'ops: stamp file not found' }, forge: { error: 'forge: stamp file not found' } };
  units = () => json({ units: UNITS, projectLanes: ['ops'], coverage, glossary: {} });
  render(palette('atlas'));
  type('zzz');
  await waitFor(() => expect(screen.getByTestId('palette-unread').textContent).toMatch(/Units of ops could not be read/));
  expect(screen.getByTestId('palette-unread').textContent).not.toMatch(/forge/);
});

it.each([[false, 0], [true, 1]])('a missing queues folder is said only in the project it belongs to (%s)', async (projectQueues, lines) => {
  units = () => json({ units: [], projectLanes: [], projectQueues, coverage: {}, warnings: ['queues dir not found'], glossary: {} });
  render(palette('atlas'));
  type('zzz');
  await tick(700);
  expect(screen.queryAllByTestId('palette-unread')).toHaveLength(lines);
});

it('names units that could not be read, and tells a project with no roadmap apart from a broken one', async () => {
  units = () => json({ error: 'x' }, 500);
  find = () => json({ error: 'roadmap map: no roadmap configured' }, 404);
  render(palette('atlas'));
  type('zzz');
  await waitFor(() => expect(screen.getByTestId('palette-unread').textContent).toMatch(/Units could not be read/));
  await waitFor(() => expect(screen.getByTestId('palette-unread').textContent).toMatch(/This project has no roadmap to search/));
  expect(screen.queryByText(/^Nothing on the roadmap or in units/)).toBeNull();
});
