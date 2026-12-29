/** First Fleet read on the real HTTP route. The external readers run against disposable data. */
import React from 'react';
import { once } from 'node:events';
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AgentStatusPill, StatusControl } from '../../src/components/cockpit/HeaderStatus.jsx';
import NotifyChip from '../../src/components/cockpit/notify/NotifyChip.jsx';
import { resetNotifyPoller } from '../../src/components/cockpit/notify/useNotifySources.js';
import { resetNotifyState } from '../../src/components/cockpit/notify/useNotifyState.js';
import WhatLine from '../../src/components/cockpit/what/WhatLine.jsx';
import { getSensitiveToken, setSensitiveToken } from '../../src/lib/compose-api.js';
import { resetUnitIndex } from '../../src/lib/useUnitIndex.js';
import { useCostMeterProps } from '../../src/components/vision/HomeFleetGlance.jsx';
import FleetPanels, { OwnerQueueCard } from '../../src/components/cockpit/FleetPanels.jsx';
import { refreshFleet, resetFleetPoller, useFleet } from '../../src/lib/fleetPoller.js';
import { Capacity } from '../../src/overview/Capacity.jsx';
import { model } from '../../src/overview/model.js';

const local = createRequire(join(process.cwd(), 'package.json'));
const { attachFleetRoutes } = local('./server/fleet-routes.js');
const { attachNotifyStateRoutes, createNotifyStateStore } = local('./server/notify-state-routes.js');
const fixtures = join(process.cwd(), 'test/fixtures/fleet');
const request = globalThis.fetch;

// Render the same shared reading in the status button, the Fleet room and the owner queue.
function Readings({ panels }) {
  const fleet = useFleet();
  const data = model('Desk', { seats: { bars: [] } }, fleet.data, fleet);
  const meter = useCostMeterProps();
  return <>
    <output data-testid="cost-ready">{meter.spend ? 'available' : 'waiting'}</output>
    <WhatLine visit={null} />
    <StatusControl /><AgentStatusPill /><NotifyChip />
    <Capacity data={data} refresh={() => {}} />
    {panels ? <FleetPanels data={fleet.data} /> : <OwnerQueueCard data={fleet.data} />}
  </>;
}

// Route only the browser's relative fetches to this disposable server and wait out pending children on cleanup.
async function withFleet(timeoutMs, check, { manual = false, initial = {}, panels = false } = {}) {
  const oldServerToken = process.env.COMPOSE_API_TOKEN;
  const oldClientToken = getSensitiveToken();
  const dir = mkdtempSync(join(tmpdir(), 'test-fleet-arrival-'));
  const count = join(dir, 'spawns');
  const releasePath = join(dir, 'reader-ready');
  const release = () => writeFileSync(releasePath, 'ready');
  const queue = join(dir, 'queue.jsonl');
  const env = {
    PATH: process.env.PATH, HOME: dir, COMPOSE_FLEET_PYTHON: process.execPath,
    COMPOSE_FLEET_SM_STATUS: join(fixtures, 'sm-status.mjs'), COMPOSE_FLEET_STRATUM_BIN: join(fixtures, 'stratum.mjs'),
    COMPOSE_FLEET_DETACHED_DIR: dir, COMPOSE_FLEET_WORKTREES_DIR: dir,
    ...(manual && { FLEET_FIXTURE_RELEASE: releasePath }), ...initial,
    FLEET_FIXTURE_COUNT: count, FLEET_FIXTURE_DELAY_MS: '3000',
  };
  const row = { id: 'test-pick', by: 'test', text: 'QUESTION: Pick a target', ts: Date.now() / 1000 };
  const app = express();
  let reads = 0;
  app.get('/api/fleet', (_req, _res, next) => { reads++; next(); });
  let server, caches;
  try {
    if (panels) {
      process.env.COMPOSE_API_TOKEN = 'test-fleet-arrival-local';
      setSensitiveToken(process.env.COMPOSE_API_TOKEN);
    }
    writeFileSync(queue, JSON.stringify({ ...row, status: 'open' }) + '\n');
    const notifyStore = createNotifyStateStore({ file: join(dir, 'notify.json') });
    const attach = target => attachFleetRoutes(target, {
      env, notifyStore, ownerQueueFile: queue, warn: () => {},
      timeoutMs: { stratum: 5000, sm_status: timeoutMs },
    });
    caches = attach(app);
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    let origin = 'http://127.0.0.1:' + server.address().port;
    const releases = [];
    globalThis.fetch = (url, options) => {
      if (url === '/api/notify/state' && options?.method === 'POST') releases.push(JSON.parse(options.body));
      return request(new URL(url, origin).href, options);
    };
    resetFleetPoller();
    resetUnitIndex();
    resetNotifyPoller();
    resetNotifyState();
    render(<Readings panels={panels} />);
    const restart = async (overrides = {}) => {
      Object.assign(env, overrides);
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
      const next = express();
      if (panels) {
        next.use(express.json());
        attachNotifyStateRoutes(next, { store: notifyStore });
      }
      caches = attach(next);
      server = next.listen(0, '127.0.0.1');
      await once(server, 'listening');
      origin = 'http://127.0.0.1:' + server.address().port;
    };
    await check({ release, releases, restart, disconnect: () => server.closeAllConnections(), origin, server, notifyStore, row, queue, count, reads: () => reads });
  } finally {
    if (manual) release();
    cleanup();
    resetUnitIndex();
    resetFleetPoller();
    globalThis.fetch = request;
    if (panels) {
      setSensitiveToken(oldClientToken);
      if (oldServerToken === undefined) delete process.env.COMPOSE_API_TOKEN;
      else process.env.COMPOSE_API_TOKEN = oldServerToken;
    }
    server?.closeAllConnections();
    server?.close();
    await Promise.all(Object.values(caches ?? {}).filter(cache => cache.spawning).map(cache => cache.get()));
    rmSync(dir, { recursive: true, force: true });
  }
}

// Keep a single slow reader in flight while both client generations read the same queue.
it('shows slots and open questions during a slow first read and replaces them with the current answers', () =>
  withFleet(8000, async ({ release, origin, notifyStore, row, queue, count, reads }) => {
    expect(screen.queryByTestId('overview-jobs-unavailable')).toBeNull();
    expect(await screen.findByText('1 / 16')).toBeTruthy();
    expect(screen.getByText(row.text)).toBeTruthy();
    expect(screen.getByTestId('header-status-summary').textContent).toMatch(/fleet loading/i);
    expect(screen.getByTestId('header-agent-fleet').textContent).toMatch(/loading/i);
    expect(screen.getByTestId('notify-chip').textContent).toMatch(/Checking alerts/i);
    expect(screen.getByTestId('cost-ready').textContent).toBe('waiting');
    expect(screen.getByTestId('header-status').dataset.failing).toBe('false');
    expect(screen.queryByTestId('overview-jobs-diagnostics')).toBeNull();
    expect(screen.queryByTestId('overview-jobs-unavailable')).toBeNull();
    expect(screen.queryByTestId('overview-fleet-retry')).toBeNull();
    expect(screen.getByText('Open jobs').closest('.pair').textContent).toMatch(/loading/i);
    expect(screen.getByText('Busy sessions').closest('.pair').textContent).toMatch(/loading/i);

    appendFileSync(queue, JSON.stringify({ ...row, status: 'closed', answer: 'done' }) + '\n');
    notifyStore.answered('ask:test-pick', { answer: 'done' });
    release();
    let body;
    await act(async () => {
      const legacy = await request(origin + '/api/fleet');
      expect(legacy.status).toBe(200);
      body = await legacy.json();
    });
    expect(body.sources.sm_status.value.jobs.value).toHaveLength(3);
    expect(body.notify.entries['ask:test-pick'].action).toBe('answered');
    await waitFor(() => expect(screen.getByText('Open jobs').closest('.pair').textContent).toMatch(/3$/));
    expect(screen.queryByText(row.text)).toBeNull();
    expect(screen.getByTestId('header-status-summary').textContent).toMatch(/busy/);
    expect(reads()).toBe(2); // one shared browser poll and the explicit legacy request
    expect(readFileSync(count, 'utf8').trim().split('\n').sort()).toEqual(['sm', 'stratum']);
  }, { manual: true }));

it('reports a broken connection during progress and distinguishes a reader timeout on the next poll', () =>
  withFleet(2000, async ({ server }) => {
    expect(await screen.findByText('1 / 16')).toBeTruthy();
    expect(screen.getByTestId('header-status-summary').textContent).toMatch(/fleet loading/i);
    server.closeAllConnections();
    expect((await screen.findByTestId('overview-fleet-failed')).textContent).toMatch(/No fleet reading yet/);
    expect(screen.getByTestId('header-status').dataset.failing).toBe('true');
    await act(async () => { await refreshFleet(); });
    expect(screen.queryByTestId('overview-fleet-failed')).toBeNull();
    expect(screen.getByTestId('overview-jobs-unavailable')).toBeTruthy();
    expect(screen.getByTestId('overview-jobs-diagnostics').textContent).toMatch(/timed out/);
    expect(screen.getByText('1 / 16')).toBeTruthy();
  }));


it('keeps the prior busy count and jobs through a slow restart, but reads a newly closed question now', () =>
  withFleet(8000, async ({ restart, queue, row }) => {
    const jobs = () => screen.getByText('Open jobs').closest('.pair').textContent;
    const busy = () => screen.getByTestId('header-status-summary').textContent;
    await waitFor(() => expect(jobs()).toMatch(/3$/), { timeout: 8000 });
    expect(busy()).toMatch(/busy/);
    expect(screen.getByText(row.text)).toBeTruthy();
    await restart();
    appendFileSync(queue, JSON.stringify({ ...row, status: 'closed', answer: 'done' }) + '\n');
    let refresh;
    act(() => { refresh = refreshFleet(); });
    await waitFor(() => expect(screen.queryByText(row.text)).toBeNull(), { timeout: 2300 });
    expect(jobs()).toMatch(/3$/);
    expect(busy()).toMatch(/busy/);
    expect(busy()).toMatch(/refresh/i);
    expect(screen.getByTestId('notify-chip').textContent).not.toMatch(/Checking alerts/i);
    expect(screen.getByTestId('notify-chip').textContent).toMatch(/refreshing/i);
    expect(screen.getByTestId('header-agent-fleet').textContent).toMatch(/refreshing/i);
    expect(screen.getByTestId('overview-fleet-time').textContent).toMatch(/refreshing/i);
    expect(screen.getByTestId('what-line').textContent).toMatch(/refreshing/i);
    expect(screen.getByTestId('cost-ready').textContent).toBe('available');
    fireEvent.click(screen.getByTestId('header-status'));
    expect(screen.getByTestId('status-fleet-time').textContent).toMatch(/refreshing/i);
    await act(async () => { await refresh; });
    expect(busy()).not.toMatch(/refresh/i);
    expect(jobs()).toMatch(/3$/);
  }), 16000);

it('an unavailable Stratum reader does not hide a known question as the next reading starts', () =>
  withFleet(8000, async ({ restart, row }) => {
    // The fixture also reports disk and context alerts. The third is the live question.
    const chip = () => screen.getByTestId('notify-chip').textContent;
    await waitFor(() => expect(chip()).toMatch(/3 alerts/), { timeout: 5000 });
    await restart({ FLEET_FIXTURE_STRATUM: 'slow', FLEET_FIXTURE_DELAY_MS: '3000' });
    let refresh;
    act(() => { refresh = refreshFleet(); });
    await waitFor(() => expect(screen.getByTestId('header-status-summary').textContent).toMatch(/refresh/i), { timeout: 2300 });
    expect(screen.getByText(row.text)).toBeTruthy();
    expect(chip()).toMatch(/3 alerts/);
    expect(screen.getByTestId('what-line')).toBeTruthy();
    expect(screen.queryByTestId('what-line-skeleton')).toBeNull();
    await act(async () => { await refresh; });
    expect(chip()).toMatch(/3 alerts/);
  }, { initial: { FLEET_FIXTURE_STRATUM: 'refused', FLEET_FIXTURE_DELAY_MS: '0' } }), 16000);

it('a connection failure keeps the latest recorded queue answer while counts go stale', () =>
  withFleet(8000, async ({ restart, queue, row, disconnect, notifyStore }) => {
    await waitFor(() => expect(screen.getByTestId('notify-chip').textContent).toMatch(/3 alerts/));
    expect(screen.getByText(row.text)).toBeTruthy();
    await restart({ FLEET_FIXTURE_DELAY_MS: '3000' });
    appendFileSync(queue, JSON.stringify({ ...row, status: 'closed', answer: 'done' }) + '\n');
    notifyStore.answered('ask:test-pick', { answer: 'done', ts: row.ts });
    let refresh;
    act(() => { refresh = refreshFleet(); });
    await waitFor(() => expect(screen.queryByText(row.text)).toBeNull(), { timeout: 2300 });
    expect(screen.getByTestId('header-status-summary').textContent).toMatch(/refresh/i);
    await act(async () => { disconnect(); await refresh; });
    expect(screen.getByTestId('header-status').dataset.failing).toBe('true');
    expect(screen.queryByText(row.text)).toBeNull();
    expect(screen.getByTestId('notify-chip').textContent).toMatch(/2 alerts/);
    expect(screen.getByText('Open jobs').closest('.pair').textContent).toMatch(/3$/);
  }, { initial: { FLEET_FIXTURE_DELAY_MS: '0' } }), 14000);

it('shows the refresh note and waits for the complete response before releasing an absent alert', () =>
  withFleet(8000, async ({ restart, releases, notifyStore }) => {
    await waitFor(() => expect(screen.getByTestId('notify-chip').textContent).toMatch(/3 alerts/));
    const key = 'ask:test-finished';
    expect(notifyStore.apply({ key, action: 'ack' }).ok).toBe(true);
    await restart({ FLEET_FIXTURE_DELAY_MS: '3000' });
    let refresh;
    act(() => { refresh = refreshFleet(); });
    await screen.findByText(/Refreshing Fleet. The last reading/, {}, { timeout: 3000 });
    expect(screen.getAllByTestId('fleet-job-row')).toHaveLength(3);
    expect(releases).toEqual([]);
    await act(async () => { await refresh; });
    await waitFor(() => expect(releases).toEqual([{ key, action: 'release' }]));
    await waitFor(() => expect(notifyStore.get().entries[key].action).toBe('released'));
    expect(screen.queryByText(/Refreshing Fleet. The last reading/)).toBeNull();
  }, { panels: true, initial: { FLEET_FIXTURE_DELAY_MS: '0' } }), 14000);
