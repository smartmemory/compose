/**
 * COMP-LAUNCH-SCOPE-1 — the Launch popover's "Filed units and wave steps" group: pick, confirm (nothing starts), result
 * (job or the launcher's refusal verbatim). A stub api only; no fetch, no launcher.
 */
import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, within, waitFor } from '@testing-library/react';

vi.mock('../../src/lib/startBuild.js', () => ({ startBuild: vi.fn(async () => ({})) }));
vi.mock('../../src/lib/wsFetch.js', () => ({ wsFetch: vi.fn(async () => new Response('{}', { status: 500 })) }));
vi.mock('../../src/components/cockpit/ops/looks/UnitRecord.jsx', () => ({ default: ({ id }) => <div data-testid="unit-record-stub">{id}</div> }));

import LaunchPopover from '../../src/components/cockpit/LaunchPopover.jsx';
import LaunchUnitsPanel from '../../src/components/cockpit/LaunchUnitsPanel.jsx';

const HOLD = "cadence_list: READY-1 hold: not on the list yet; next refresh due about 05:44 CST";
const LIST = {
  sources: { launcher: 'ok', stamps: 'ok' }, readOnly: false,
  entries: [
    { id: 'READY-1', kind: 'unit', lane: 'lead-x', title: 'A ready unit', model: 'sonnet', workKind: 'author', launchable: true, label: 'ready-sonnet', hold: { decision: 'hold', line: HOLD } },
    { id: 'WAVEU-1', kind: 'wave', lane: 'lead-x', model: 'opus', workKind: 'author', launchable: true, wave: { wave: 'W-1', step: 's1' } },
    { id: 'NOMODEL-1', kind: 'unit', lane: 'lead-x', launchable: false, why: 'not launchable here: the brief names no model (`model:`)' },
  ],
};
const PLAN = { planHash: 'f'.repeat(64), words: { command: 'detach_job.py run', unit: 'READY-1', model: 'sonnet', engine: 'claude', workKind: 'author', label: 'ready-sonnet', session: 'lead-x', cwd: '/w', report: '/w/r.md', seat: 'picked by the launcher at start' } };

function stubApi({ list = LIST, plan = PLAN, launch = { ok: true, job: { label: 'ready-sonnet', session: 'lead-x', account: 'seat2' } } } = {}) {
  return { fetchLaunchables: vi.fn(async () => list), fetchPlan: vi.fn(async () => plan), launchPlanned: vi.fn(async () => launch) };
}

afterEach(cleanup);

describe('LaunchUnitsPanel', () => {
  it('note 1: the popover holds both groups, the lifecycle form unchanged', async () => {
    const api = stubApi();
    render(<LaunchPopover activeBuild={null} onClose={() => {}} unitsApi={api} />);
    expect(screen.getByTestId('launch-group-units')).toBeTruthy();
    const life = screen.getByTestId('launch-group-lifecycle');
    expect(within(life).getByText('Start a Compose feature lifecycle')).toBeTruthy();
    expect(within(life).getByTestId('launch-mode-fix')).toBeTruthy();
    await screen.findByTestId('launch-entry-READY-1');
  });

  it('notes 2-5: launchable rows offer Choose, the hold line is verbatim, the rest is collapsed with its reason', async () => {
    render(<LaunchUnitsPanel api={stubApi()} />);
    await screen.findByTestId('launch-entry-READY-1');
    expect(screen.getByTestId('launch-hold-READY-1').textContent).toBe(HOLD);
    expect(screen.getByText('W-1 / s1: WAVEU-1')).toBeTruthy();
    expect(screen.queryByTestId('launch-entry-NOMODEL-1')).toBeNull();
    fireEvent.click(screen.getByTestId('launch-units-other-toggle'));
    expect(screen.getByTestId('launch-why-NOMODEL-1').textContent).toMatch(/names no model/);
    expect(screen.queryByTestId('launch-choose-NOMODEL-1')).toBeNull();
  });

  it('notes 6-7: Choose shows the plan and starts nothing; Launch calls the launcher once with the shown hash', async () => {
    const api = stubApi();
    render(<LaunchUnitsPanel api={api} />);
    fireEvent.click(await screen.findByTestId('launch-choose-READY-1'));
    await screen.findByTestId('launch-confirm');
    expect(screen.getByTestId('launch-word-command').textContent).toBe('detach_job.py run');
    expect(screen.getByTestId('launch-word-seat').textContent).toBe('picked by the launcher at start');
    expect(api.launchPlanned).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('launch-confirm-go'));
    await screen.findByTestId('launch-result-ok');
    expect(api.launchPlanned).toHaveBeenCalledTimes(1);
    expect(api.launchPlanned.mock.calls[0][1]).toBe(PLAN.planHash);
    expect(screen.getByText('ready-sonnet')).toBeTruthy();
    fireEvent.click(screen.getByTestId('launch-live-toggle'));
    expect(screen.getByTestId('unit-record-stub').textContent).toBe('READY-1');
  });

  it('note 8: a refusal shows the launcher words verbatim with only Back and Close', async () => {
    const reason = "HOLD author launch READY-1: waits for Cadence's list ... passes at the next refresh, due about 05:44 CST";
    const api = stubApi({ launch: { ok: false, refusal: { reason, code: 2 } } });
    render(<LaunchUnitsPanel api={api} />);
    fireEvent.click(await screen.findByTestId('launch-choose-READY-1'));
    fireEvent.click(await screen.findByTestId('launch-confirm-go'));
    const box = await screen.findByTestId('launch-result-refused');
    expect(screen.getByTestId('launch-refusal').textContent).toBe(reason);
    expect(within(box).getByText('The launcher refused')).toBeTruthy();
    expect(within(box).getAllByRole('button').map((b) => b.textContent)).toEqual(['Back', 'Close']);
    expect(api.launchPlanned).toHaveBeenCalledTimes(1);
  });

  it('note 9: no input exists for an owner quote, seat, model, effort or label', async () => {
    render(<LaunchPopover activeBuild={null} onClose={() => {}} unitsApi={stubApi()} />);
    const group = screen.getByTestId('launch-group-units');
    await screen.findByTestId('launch-entry-READY-1');
    fireEvent.click(screen.getByTestId('launch-choose-READY-1'));
    await screen.findByTestId('launch-confirm');
    expect(group.querySelectorAll('input, textarea, select, [contenteditable]').length).toBe(0);
    expect(group.textContent).not.toMatch(/owner|override/i);
  });

  it('note 12: an unreachable or read-only list offers nothing to click', async () => {
    render(<LaunchUnitsPanel api={stubApi({ list: { error: 'list route answered 500' } })} />);
    expect((await screen.findByTestId('launch-units-error')).textContent).toMatch(/list route answered 500/);
    cleanup();
    const ro = { readOnly: true, sources: { launcher: 'launcher not found at /s/detach_job.py (not found)', stamps: 'ok' }, entries: [{ ...LIST.entries[2] }] };
    render(<LaunchUnitsPanel api={stubApi({ list: ro })} />);
    expect((await screen.findByTestId('launch-units-readonly')).textContent).toMatch(/launcher not found at/);
    await waitFor(() => expect(screen.queryAllByText('Choose').length).toBe(0));
  });
});
