// Exercise the real reader on a disposable HTTP workspace with no fleet or launcher mounted.
import React, { useState } from 'react';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { once } from 'node:events';
import express from 'express';
import { expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { getWorkspaceId, setWorkspaceId } from '../../src/lib/wsFetch.js';
import { waveProject } from '../helpers/wave-project.js';
import { catalog, dependencyPlan } from '../../src/components/roadmap/reader/model.js';
import { Target } from '../../src/components/roadmap/reader/Paths.jsx';
import { Execution } from '../../src/components/roadmap/reader/Execution.jsx';
import { changeSelection, readSelection } from '../../src/components/roadmap/reader/navigation.js';

const load = createRequire(join(process.cwd(), 'package.json'));
const { attachReader } = load('./server/roadmap-reader.js');
const { claimStart } = load('./lib/roadmap-launch-receipts.js');
const workspace = 'test-waves';

async function project(t) {
  const app = express(), sent = [];
  const source = waveProject({ enrolled: true });
  const prior = getWorkspaceId(), original = globalThis.fetch;
  let server;
  t.onTestFinished(() => {
    cleanup();
    server?.close();
    globalThis.fetch = original;
    setWorkspaceId(prior);
    source.close();
  });
  app.use((req, res, next) => {
    sent.push(req.method + ' ' + req.path);
    req.workspace = { id: workspace, root: source.root };
    next();
  });
  attachReader(app);
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  globalThis.fetch = (url, options) => {
    const address = new URL(url, origin);
    if (address.origin !== origin) throw Error('Only the test reader is available');
    return original(address.href, options);
  };
  setWorkspaceId(workspace);
  claimStart(source.root, { request: 'held-test', unit: 'API-A', feature: 'app:API-1', workspace, digest: 'test' });
  const reply = await fetch('/api/roadmap/reader', { headers: { 'X-Compose-Workspace-Id': workspace } });
  expect(reply.status).toBe(200);
  return { data: await reply.json(), source, sent };
}

function Journey({ data }) {
  const [reference, keepReference] = useState(null);
  const [address, set] = useState({ tab: 'graph', target: 'app:SHIP-1', width: '2' });
  const index = catalog(data.features);
  const route = readSelection(address, index);
  const go = changes => set({ ...address, ...changeSelection(route, changes, index, data.project) });
  if (route.tab === 'graph') return <Target {...{ route, go, index }}
    target={index.byId.get(route.target)} graph={dependencyPlan(index, route.target)} />;
  const observations = { rows: [], refresh() {} };
  const handoffs = { off: true, refresh() {} };
  return <Execution {...{ data, index, go, route, observations, handoffs, reference, keepReference }} />;
}

const click = name => fireEvent.click(screen.getByRole('button', { name }));
const choose = (name, value) => fireEvent.change(screen.getByRole('combobox', { name }), { target: { value } });

it('carries the exact graph target to waves and compares worker and machine limits without a write or start', async t => {
  const { data, source, sent } = await project(t);
  const before = source.state();
  render(<Journey data={data} />);
  click('Preview target waves');
  expect(screen.getByRole('combobox', { name: 'Target' }).value).toBe('app:SHIP-1');
  expect(screen.getByLabelText('Proposed execution waves').textContent).not.toContain('FREE-1');
  expect(screen.getByText('Tied longest paths', { exact: false }).closest('details').textContent).toContain('SHIP-1 needs');
  click('Compare capacity');
  const proposed = await screen.findByLabelText('Proposed simulation');
  expect(proposed.textContent).toContain('4 waves');
  expect(proposed.textContent).toContain('Time in waves60 min');
  expect(screen.getByLabelText('Same selection').textContent).toContain('Time in waves40 min');
  expect(screen.queryByText(/offline simulation/i)).toBeNull();
  expect(screen.queryByText(/Review launch|Monitor wave|can start now/)).toBeNull();
  const why = screen.getByText('Why wave 3 for app:API-1?');
  fireEvent.click(why);
  await within(why.closest('details')).findByText(/worker slots were taken/);
  choose('Simulated workers', '3');
  expect(proposed.textContent).toContain('3 waves');
  choose('Machine slots', '1');
  expect(proposed.textContent).toContain('4 waves');
  const moved = screen.getByText('Why wave 3 for app:API-1?');
  fireEvent.click(moved);
  await within(moved.closest('details')).findByText(/machine slots were taken/);
  choose('Compare against', 'active');
  expect(screen.getByLabelText('Active plan').textContent).toContain('1 wave');
  choose('Target', 'app:FREE-1');
  expect(proposed.textContent).toContain('1 wave');
  expect(screen.getByLabelText('Proposed placements').textContent).not.toContain('SHIP-1');
  click('Return to readiness');
  expect(screen.getByRole('combobox', { name: 'Target' }).value).toBe('app:FREE-1');
  expect(sent.filter(s => s.endsWith('/reader/plan'))).toHaveLength(1);
  expect(sent.every(s => s.startsWith('GET '))).toBe(true);
  expect(source.state()).toEqual(before);
});

it('labels unavailable graph evidence and keeps offline capacity changes inert', async t => {
  const { data, source, sent } = await project(t);
  source.change('BASE-1', { remainingMinutes: 45 });
  const before = source.state();
  render(<Journey data={data} />);
  click('Preview target waves');
  click('Compare capacity');
  const warning = await screen.findByText(/Offline simulation/);
  expect(warning.textContent).toMatch(/source changed/i);
  expect(screen.getByLabelText('Capacity evidence').textContent).toContain('Unavailable');
  choose('Simulated workers', '12');
  expect(screen.getByLabelText('Proposed simulation').textContent).toContain('12 parallel places');
  expect(screen.queryByText(/Review launch|Monitor wave|can start now/)).toBeNull();
  expect(source.state()).toEqual(before);
  expect(sent.every(s => s.startsWith('GET '))).toBe(true);
});

it('dates a launch reading and excludes stale, future and unavailable evidence from capacity', async () => {
  const { launchEvidence } = await import('../../src/components/roadmap/reader/useExecution.js');
  const { Evidence } = await import('../../src/components/roadmap/reader/WaveDetails.jsx');
  const now = Date.now();
  const at = age => new Date(now - age).toISOString();
  const reading = { at: at(119999), entries: [], waveLimit: { max: 8 }, complete: true };
  expect(launchEvidence(reading, now).reading).toBe(reading);
  for (const row of [{ ...reading, at: at(120000) }, { ...reading, at: at(-1) }, { ...reading, stale: true }]) {
    const live = launchEvidence(row, now);
    expect(live.reading).toBeNull();
    const view = render(<Evidence live={live} />);
    expect(screen.getByLabelText('Capacity evidence').textContent).toContain('Out of date');
    view.unmount();
  }
  for (const row of [null, {}, { at: 'unknown' }]) expect(launchEvidence(row, now).reading).toBeNull();
});

it('retains a dated active reference through a changed roadmap and releases it without retaining approval controls', async t => {
  const { data, source, sent } = await project(t);
  const view = render(<Journey data={data} />);
  click('Preview target waves');
  click('Compare capacity');
  await screen.findByLabelText('Proposed simulation');
  choose('Compare against', 'active');
  click('Keep active plan across reload');
  const saved = await screen.findByLabelText('Saved active plan');
  const revision = saved.querySelector('small[title]').title;
  expect(saved.textContent).toContain('Time in waves40 min');
  source.change('FREE-1', { remainingMinutes: 55 });
  const before = source.state();
  const reply = await fetch('/api/roadmap/reader?load=1', { headers: { 'X-Compose-Workspace-Id': workspace } });
  const next = await reply.json();
  expect(next.revision).not.toBe(data.revision);
  view.rerender(<Journey data={next} />);
  choose('Target', 'app:FREE-1');
  const proposed = await screen.findByLabelText('Proposed simulation');
  expect(proposed.querySelector('small[title]').title).not.toBe(revision);
  expect(proposed.textContent).toContain('Time in waves55 min');
  expect(screen.getByLabelText('Saved active plan').querySelector('small[title]').title).toBe(revision);
  click('Release reference');
  expect(screen.getByLabelText('Active plan').textContent).toContain('Time in waves55 min');
  expect(screen.queryByLabelText('Saved active plan')).toBeNull();
  expect(sent.every(s => s.startsWith('GET '))).toBe(true);
  expect(source.state()).toEqual(before);
});
