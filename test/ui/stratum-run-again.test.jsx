/** COMP-ROOM-BUILD (rows 070, A05-N14, STRATUM-2, STRATUM-6): from a run to its saved workflow, to "Start again" and beside another run. */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const starts = vi.hoisted(() => ({ startBuild: vi.fn(), checkRetry: vi.fn() }));
vi.mock('../../src/lib/startBuild.js', async (original) => ({ ...(await original()), ...starts }));
import StratumView from '../../src/components/cockpit/StratumView.jsx';
import { resetPaneMemory } from '../../src/components/cockpit/PaneSwitcher.jsx';
import { requestRoomFocus, resetRoomFocus } from '../../src/components/cockpit/roomFocus.js';

const linked = typeof __STRATUM_UI__ !== 'undefined' && __STRATUM_UI__;
const at = '2026-12-24T00:00:00Z';
const doc = (id) => ({ version: 1, contracts: { Result: { summary: 'string' } }, flows: { entry: 'main', main: { input: {}, output: { from: id, contract: 'Result' }, steps: [{ id, do: 'write it', agent: 'claude' }] } } });
let n = 0;
let ws;
const run = (id, more = {}) => ({
  id, flowName: 'main', status: 'failed', displayStatus: 'failed', workflowVersion: 'text-1', project: { name: ws, root: `/tmp/${ws}` },
  stepCount: 1, completedSteps: 0, currentStepId: null, round: 0, maxRounds: null, startedAt: at, updatedAt: at, spent: {}, waitingGates: 0,
  steps: [{ id: 'write', kind: 'do', do: 'write it' }],
  stepStates: { write: { status: 'failed', attempts: [{ attempt: 1, at }], failure: { attempt: 1, reason: 'no luck' } } }, events: [], ...more,
});
const build = (more = {}) => ({ featureCode: 'DEMO-1', mode: 'feature', flowId: 'r1', status: 'failed', completedAt: at, workflow: 'local_check', task: 'Check the folder', ...more });
function clientWith({ runs = [run('r1')], builds = [], specs = [] } = {}) {
  return {
    versionedSpecs: true,
    listRuns: vi.fn(async () => runs), getRun: vi.fn(async (id) => runs.find((r) => r.id === id) ?? null),
    listGates: vi.fn(async () => []), resolveGate: vi.fn(),
    getRunSpec: vi.fn(async () => doc('from_run')),
    listSpecs: vi.fn(async () => specs),
    readSpec: vi.fn(async (name) => ({ spec: doc('from_saved'), version: `${name}-file-1`, workflowVersion: specs.find((s) => s.name === name)?.workflowVersion })),
    saveSpec: vi.fn(async (name) => ({ ok: true, name, created: false, version: 'file-2', workflowVersion: 'text-2' })),
    builds: vi.fn(async (filter) => builds.filter((b) => Object.entries(filter).every(([k, v]) => b[k] === v))),
  };
}
const show = (client, target) => {
  requestRoomFocus('stratum', target);
  return render(<StratumView client={client} host={{ workspace: { id: ws, root: `/tmp/${ws}` } }} />);
};
const status = () => screen.getByTestId('builder-status').textContent;

describe.skipIf(!linked)('from a Stratum run', () => {
  beforeEach(() => {
    resetPaneMemory(); resetRoomFocus(); sessionStorage.clear(); ws = `again-${++n}`;
    starts.startBuild.mockReset().mockResolvedValue({ started: true });
    starts.checkRetry.mockReset().mockResolvedValue({ state: 'ready', digest: 'd1', goesOn: false, why: 'It starts from the beginning.', runAgain: [], conditional: [], notRun: [], kept: [], invalidated: [], joins: [], reopens: [], notes: [] });
    vi.stubGlobal('fetch', vi.fn(() => { throw new Error('a component fetched'); }));
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  describe('to its workflow', () => {
    it('opens the saved workflow under its name and version, and a save checks the version that was opened', async () => {
      const client = clientWith({ specs: [{ name: 'site', workflowVersion: 'text-1' }, { name: 'other', workflowVersion: 'text-9' }] });
      show(client, { kind: 'flow', runId: 'r1' });
      await waitFor(() => expect(status()).toBe('Opened site, the saved workflow run r1 was started with'));
      expect(screen.getByTestId('builder-save-name').value).toBe('site');
      expect(screen.getByTestId('stratum-builder-pane').textContent).toContain('text-1');
      fireEvent.click(screen.getByTestId('builder-save'));
      await waitFor(() => expect(client.saveSpec).toHaveBeenCalled());
      expect(client.saveSpec.mock.calls[0][2]).toBe('site-file-1');
    });

    it('keeps the text of the run when the saved workflow was changed since, and says so', async () => {
      const client = clientWith({ specs: [{ name: 'site', workflowVersion: 'text-2' }] });
      show(client, { kind: 'flow', runId: 'r1' });
      await waitFor(() => expect(status()).toContain('it was changed since or never saved'));
      expect(screen.getByTestId('builder-save-name').value).toBe('');
      expect(client.readSpec).not.toHaveBeenCalled();
      expect(screen.getByTestId('stratum-builder-pane').textContent).toContain('from_run');
    });

    it('does not pick one of two workflows with the same text, nor one for a run of another project', async () => {
      const specs = [{ name: 'site', workflowVersion: 'text-1' }, { name: 'copy', workflowVersion: 'text-1' }];
      const { unmount } = show(clientWith({ specs }), { kind: 'flow', runId: 'r1' });
      await waitFor(() => expect(status()).toContain('the same text is saved as site and copy'));
      unmount(); resetRoomFocus(); ws = `again-${++n}`;
      show(clientWith({ specs: specs.slice(0, 1), runs: [run('r1', { project: { name: 'far', root: '/tmp/far' } })] }), { kind: 'flow', runId: 'r1' });
      await waitFor(() => expect(status()).toContain('not recorded for the project you have open'));
    });
  });

  describe('Start again', () => {
    it('opens the confirmation, and only the confirmation starts the retry', async () => {
      show(clientWith({ builds: [build()] }), { kind: 'run', id: 'r1' });
      fireEvent.click(await screen.findByTestId('run-again'));
      const dialog = await screen.findByRole('dialog');
      expect(starts.startBuild).not.toHaveBeenCalled();
      expect(starts.checkRetry).toHaveBeenCalledWith(expect.objectContaining({ featureCode: 'DEMO-1', retryOf: { completedAt: at, flowId: 'r1' } }));
      const confirm = await within(dialog).findByRole('button', { name: 'Confirm restart' });
      await waitFor(() => expect(confirm.disabled).toBe(false));
      fireEvent.click(confirm);
      await waitFor(() => expect(starts.startBuild).toHaveBeenCalledTimes(1));
      expect(starts.startBuild.mock.calls[0][0]).toMatchObject({ featureCode: 'DEMO-1', mode: 'feature', retryOf: { flowId: 'r1', preview: 'd1' } });
    });

    it.each([
      ['a finished build', [build({ status: 'complete' })]],
      ['an older attempt', [build({ flowId: 'r9', completedAt: '2026-12-25T00:00:00Z' }), build()]],
    ])('names the workflow and the task, and runs that very build once more for %s', async (_what, builds) => {
      show(clientWith({ builds }), { kind: 'run', id: 'r1' });
      fireEvent.click(await screen.findByTestId('run-again'));
      const dialog = within(await screen.findByRole('dialog'));
      expect(dialog.getByText(/Workflow local_check/)).toBeTruthy();
      expect(dialog.getByText('Check the folder')).toBeTruthy();
      expect(dialog.queryByText(/Feature build/)).toBeNull();
      fireEvent.click(dialog.getByRole('button', { name: 'Confirm start' }));
      await waitFor(() => expect(starts.startBuild).toHaveBeenCalledWith({ featureCode: 'DEMO-1', mode: 'feature', again: { flowId: 'r1', completedAt: at } }));
    });

    it('says what became of the build, and a refusal in its own words', async () => {
      const said = [];
      const hear = (event) => said.push([event.detail.level, event.detail.message]);
      window.addEventListener('compose:notify', hear);
      try {
        show(clientWith({ builds: [build({ status: 'complete' })] }), { kind: 'run', id: 'r1' });
        const go = async () => {
          fireEvent.click(await screen.findByTestId('run-again'));
          fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Confirm start' }));
        };
        starts.startBuild.mockResolvedValueOnce({ status: 'complete' });
        await go();
        await waitFor(() => expect(said).toEqual([['info', 'DEMO-1 · complete']]));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        starts.startBuild.mockRejectedValueOnce(Object.assign(new Error('DEMO-1 is being built already. Nothing was started.'), { status: 409 }));
        await go();
        await waitFor(() => expect(said[1]).toEqual(['warn', 'DEMO-1 is being built already. Nothing was started.']));
      } finally { window.removeEventListener('compose:notify', hear); }
    });

    it.each([
      ['a run Compose did not start', {}, {}, 'Compose did not start this run'],
      ['a run that is still going', { displayStatus: 'awaiting_gate' }, {}, 'has not ended yet'],
      ['a run of another project', { project: { name: 'far', root: '/tmp/far' } }, {}, 'belongs to another project'],
      ['a build whose workflow is not on record', {}, { builds: [build({ workflow: undefined })] }, 'no record of the workflow'],
      ['a build of another kind', {}, { builds: [build({ mode: 'gsd' })] }, 'cannot be started again from a run'],
    ])('says why it is missing for %s', async (_what, more, rest, words) => {
      show(clientWith({ runs: [run('r1', more)], ...rest }), { kind: 'run', id: 'r1' });
      expect((await screen.findByTestId('run-again-why')).textContent).toContain(words);
      expect(screen.queryByTestId('run-again')).toBeNull();
    });

    it('says when the build history cannot be read, and asks again on a click', async () => {
      const client = clientWith({ builds: [build()] });
      client.builds.mockRejectedValueOnce(new Error('disk'));
      show(client, { kind: 'run', id: 'r1' });
      expect((await screen.findByTestId('run-again-why')).textContent).toContain('could not be checked: disk');
      fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
      expect(await screen.findByTestId('run-again')).toBeTruthy();
    });
  });

  it('puts two runs beside each other, keeps them over a reload, and goes back to the run', async () => {
    const client = clientWith({ runs: [run('r1'), run('r2', { displayStatus: 'complete', stepStates: { write: { status: 'succeeded', attempts: [], output: 'text' } } })] });
    show(client, { kind: 'run', id: 'r1' });
    fireEvent.click(await screen.findByRole('button', { name: 'compare with another run' }));
    fireEvent.change(await screen.findByLabelText('compare with'), { target: { value: 'r2' } });
    expect((await screen.findByTestId('compare-first')).textContent).toContain('First difference: write, ended another way');
    cleanup(); resetRoomFocus();
    render(<StratumView client={client} host={{ workspace: { id: ws, root: `/tmp/${ws}` } }} />);
    fireEvent.click(await screen.findByRole('button', { name: /back to run r1/ }));
    expect(await screen.findByTestId('step-drawer')).toBeTruthy();
    expect(screen.queryByTestId('compare-first')).toBeNull();
  });
});
