/** COMP-V2-ACCEPTANCE-FIXES-1, A05-F3: a Stratum run or gate says whose project it is, on the list, the run page and the gate. */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import StratumView from '../../src/components/cockpit/StratumView.jsx';
import { resetPaneMemory } from '../../src/components/cockpit/PaneSwitcher.jsx';

const linked = typeof __STRATUM_UI__ !== 'undefined' && __STRATUM_UI__;
const HERE = { id: 'report-desk', root: '/w/report-desk' };
const OWN = { root: '/w/report-desk', name: 'report-desk' };
const SIDE = { root: '/w/side-desk', name: 'side-desk' };
const run = (id, project) => ({
  id, flowName: 'flow-' + id, status: 'running', displayStatus: 'awaiting_gate', stepCount: 1, completedSteps: 0, currentStepId: 'ship',
  round: 0, startedAt: new Date().toISOString(), updatedAt: new Date().toISOString(), spent: {}, waitingGates: 1, ...(project && { project }),
});
const gate = (runId, project) => ({
  runId, stepId: 'ship', flowName: 'flow-' + runId, round: 0, token: 't', gateToken: 't', artifact: null, show: null, choices: ['approve', 'revise', 'kill'],
  waitingSince: new Date().toISOString(), ...(project && { project }),
});
const client = (over = {}) => ({
  listRuns: vi.fn(async () => [run('own', OWN), run('side', SIDE), run('old')]), getRun: vi.fn(async () => null),
  listGates: vi.fn(async () => [gate('own', OWN)]), resolveGate: vi.fn(), ...over,
});
const show = (c) => { resetPaneMemory(); return render(<StratumView client={c} host={{ workspace: HERE }} />); };
afterEach(() => { cleanup(); resetPaneMemory(); });

describe.skipIf(!linked)('A05-F3: whose run and whose gate', () => {
  it('the runs list names each run\'s project, marks another one, and says when none was recorded', async () => {
    show(client());
    expect((await screen.findByText(/flow-own/)).textContent).toMatch(/flow-own · report-desk$/);
    expect(screen.getByText(/flow-side/).textContent).toMatch(/side-desk \(another project\)/);
    expect(screen.getByText(/flow-old/).textContent).toMatch(/project not recorded/);
  });

  it('a gate of another project says so beside its buttons and above the list, before it can be approved', async () => {
    const c = client({ listGates: vi.fn(async () => [gate('own', OWN), gate('side', SIDE)]) });
    show(c);
    fireEvent.click(screen.getByRole('tab', { name: 'Gates' }));
    expect((await screen.findByText(/flow-side/)).textContent).toMatch(/side-desk \(another project\)/);
    expect(screen.getByTestId('gates-other-project').textContent).toMatch(/another project.*side-desk/);
    expect(c.resolveGate).not.toHaveBeenCalled();
  });

  it('A07-X13: an approval nobody waits for has no buttons, the page says what to do instead', async () => {
    const stopped = 'The New that asked for this approval is not running any more, so nothing would go on. Start New again.';
    show(client({ listGates: vi.fn(async () => [gate('own', OWN), { ...gate('side', SIDE), stopped }, { ...gate('old', OWN), stopped }]) }));
    fireEvent.click(screen.getByRole('tab', { name: 'Gates' }));
    expect(await screen.findByText(/flow-own/)).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Approve' })).toHaveLength(1);
    const note = screen.getByTestId('gates-stopped').textContent;
    expect(note).toContain(stopped);
    expect(note).toMatch(/flow-side · side-desk \(another project\), flow-old · report-desk/); // the same flow can wait in several projects
    expect(screen.queryByTestId('gates-other-project')).toBeNull(); // there is nothing to decide for that project
  });

  it('with only this project\'s gates nothing extra is said', async () => {
    show(client());
    fireEvent.click(screen.getByRole('tab', { name: 'Gates' }));
    expect((await screen.findByText(/flow-own/)).textContent).toMatch(/report-desk/);
    expect(screen.queryByTestId('gates-other-project')).toBeNull();
  });
});

describe('A05-F3: the words', () => {
  it('folders decide, then names; nothing recorded claims nothing', async () => {
    const { ofAnotherProject, projectWords, withProjects } = await import('../../src/lib/clients/stratumProject.js');
    const rows = [
      [OWN, HERE, false], [{ root: '/w/report-desk/', name: 'report-desk' }, HERE, false], [{ root: '/w/report-desk/sub', name: 'sub' }, HERE, false],
      [{ root: '/x/report-desk', name: 'report-desk' }, HERE, true], [{ root: '/w/report-desk-2', name: 'report-desk-2' }, HERE, true],
      [{ name: 'side-desk' }, HERE, true], [{ name: 'report-desk' }, HERE, false], [undefined, HERE, false], [SIDE, {}, false],
    ];
    for (const [project, chosen, want] of rows) expect(ofAnotherProject(project, chosen), JSON.stringify(project)).toBe(want);
    expect(projectWords(undefined, HERE)).toBe('project not recorded');
    // a run file Stratum could not read has no flow name: its row stays as Stratum sent it; the run page's read is named too
    const bad = { id: 'x', flowName: '', status: 'unreadable' };
    const c = withProjects({ listRuns: async () => [bad], getRun: async () => run('side', SIDE), listGates: async () => [] }, HERE);
    expect(await c.listRuns()).toEqual([bad]);
    expect((await c.getRun('side')).flowName).toBe('flow-side · side-desk (another project)');
  });
});
