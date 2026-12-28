/**
 * No screen shows a reader's own text (COMP-V2-ACCEPTANCE-FIXES-1 row 2): a path, an error code or class, a status number.
 * It says what could not be read, and the raw text is in the browser console.
 */
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

vi.mock('../../src/components/cockpit/useCadenceUiAvailable.js', () => ({ default: () => true, useCadenceUiAvailability: () => 'yes' }));
import ProcessView from '../../src/components/cockpit/ProcessView.jsx';
import LanePage from '../../src/components/ribbon/lane/LanePage.jsx';
import FleetUsage from '../../src/components/usage/FleetUsage.jsx';
import AgentsTab from '../../src/mobile/tabs/AgentsTab.jsx';
import TemplateSelector from '../../src/components/vision/TemplateSelector.jsx';
import { resetProcessPoller } from '../../src/lib/processPoller.js';
import { resetFleetPoller } from '../../src/lib/fleetPoller.js';
import { lostWords, whyWords } from '../../src/lib/sourceWords.js';

const RAW = "ENOENT: no such file or directory, open '/Users/x/ops/status/out/hub/summary.json'";
const SEEN = /ENOENT|\/Users|HTTP \d|\.json|Error:|OPS-STATUS|route \d/;
const envelope = () => JSON.parse(readFileSync(join(process.cwd(), 'test/fixtures/process/api-process.json'), 'utf8'));
let warned;
const serve = (answers) => vi.stubGlobal('fetch', vi.fn(async (url) => {
  const hit = Object.entries(answers).find(([path]) => String(url).startsWith(path));
  const [status, body] = hit?.[1] ?? [200, {}];
  return { ok: status < 400, status, json: async () => body, text: async () => '' };
}));
beforeEach(() => {
  resetProcessPoller(); resetFleetPoller();
  warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('a sentence for a person stays, a raw text goes to the console', () => {
  expect(whyWords('Connection lost. Waiting to refresh.')).toBe('Connection lost. Waiting to refresh.');
  expect([whyWords('HTTP 500'), whyWords('Build history response unavailable'), whyWords(null)]).toEqual(['', '', '']);
  expect(whyWords(RAW)).toBe('');
  expect(whyWords('Cannot read /srv/x/y.json.')).toBe('');
  expect(lostWords('The list of chains', RAW)).toBe('The list of chains was not found.');
  expect(lostWords('The list of chains', 'HTTP 502')).toBe('The list of chains could not be read.');
  expect(warned.mock.calls.flat()).toContain(RAW);
});

it('Process names what is missing, for the report, one lane, the table, the history and the times', async () => {
  const env = envelope();
  const lane = Object.keys(env.sources.builder.value.pages)[0];
  env.sources.builder.value.pages[lane].failed = { time: '10:00', reason: `RuntimeError: ${RAW}` };
  env.sources.builder.value.table = null;
  env.sources.builder.value.tableError = 'process.json: process.json not JSON';
  env.sources.history = { value: null, error: 'history: could not read the KPI history file (EACCES)' };
  env.sources.stamps = { value: null, error: RAW };
  serve({ '/api/process': [200, env] });
  render(<ProcessView />);
  expect((await screen.findByTestId('process-rollup-missing-text')).textContent).toBe('The table of all lanes could not be read.');
  expect(screen.getByTestId('process-page-failed').textContent).toBe('The last update of these figures failed at 10:00. A file it reads was not found. The figures shown are from the last update that worked.');
  expect(screen.getByTestId('process-history-note').textContent).toBe('The history of the figures could not be read.');
  expect(screen.getByTestId('process-unavailable-p6').textContent).toBe('The list of work was not found.');
  expect(document.body.textContent).not.toMatch(SEEN);
});

it('the page of a lane', async () => {
  serve({});
  const lane = { lane: 'x', title: 'Lane x', units: [], landed: [], segments: [] };
  render(<LanePage lane={lane} client={{ getChains: async () => { throw new Error(RAW); } }} />);
  expect((await screen.findByTestId('lane-chain-error')).textContent).toBe('The list of chains was not found.');
});

it('Usage, for the seats and both spending cards', async () => {
  const bad = { value: null, error: `RuntimeError: ${RAW}` };
  serve({ '/api/fleet': [200, { generated: 'x', sources: { sm_status: { value: { ceiling: bad, spend: bad }, error: null, ts: 1 } } }] });
  render(<FleetUsage client={{ getSeats: async () => { throw new Error('usage seats failed (502)'); }, getCredit: async () => ({ credit: null }) }} />);
  await waitFor(() => expect(screen.getByTestId('usage-seats-error').textContent).toBe('The usage of the seats could not be read.'));
  await waitFor(() => expect(screen.getByTestId('usage-fleet-ceiling').textContent).toContain('The spending limit was not found.'));
  expect(screen.getByTestId('usage-fleet-spend').textContent).toContain('The spending was not found.');
  expect(document.body.textContent).not.toMatch(SEEN);
});

it('the list of templates of a pipeline', async () => {
  serve({ '/api/pipeline/templates': [500, {}] });
  render(<TemplateSelector />);
  expect((await screen.findByRole('alert')).textContent).toBe('The list of templates could not be read.Refresh');
});

it('the phone, for the agents, the gates and the session', async () => {
  serve({ '/api/agents/tree': [500, { error: RAW }], '/api/agent': [500, {}] });
  render(<AgentsTab gatesError="HTTP 500" />);
  expect(await screen.findByText('Could not load spawned agents.')).toBeTruthy();
  expect(screen.getByText('Could not load pending gates.')).toBeTruthy();
  expect(document.body.textContent).not.toMatch(SEEN);
});
