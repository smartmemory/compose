/**
 * COMP-PARITY-8: BuildAllGsdControl dispatches the two batch-grade build verbs
 * (`build --all`, `gsd <CODE>`) through the shared startBuild helper.
 *
 * startBuild is mocked here (not fetch): the integrator-owned startBuild.js
 * change that omits featureCode for mode:'all' has not landed yet, so this test
 * asserts the *payload the component hands to startBuild* — the contract this
 * component owns — independent of how startBuild later serializes it. Wrapped in
 * <DialogProvider> so the confirm-gated Build-all path resolves through the real
 * dialog (dashboard-kill-guardrail.test.jsx pattern).
 */
import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

// Mock the shared dispatch helper before importing the component under test.
vi.mock('../../src/lib/startBuild.js', () => ({
  startBuild: vi.fn(async () => ({})),
  checkGsd: vi.fn(),
  checkBuildAll: vi.fn(),
}));
vi.mock('../../src/components/cockpit/NotificationBar.jsx', () => ({ notify: vi.fn() }));

import { DialogProvider } from '../../src/components/ui/DialogProvider.jsx';
import BuildAllGsdControl from '../../src/components/cockpit/BuildAllGsdControl.jsx';
import { checkBuildAll, checkGsd, startBuild } from '../../src/lib/startBuild.js';
import { notify } from '../../src/components/cockpit/NotificationBar.jsx';

function renderControl() {
  return render(
    <DialogProvider>
      <BuildAllGsdControl />
    </DialogProvider>,
  );
}

const PLAN = {
  policy: 'declared',
  order: [
    { code: 'BD-1', title: 'The desk', status: 'PLANNED' },
    { code: 'BD-4', title: 'The lamp', status: 'IN_PROGRESS', prerequisites: ['BD-1'] },
  ],
  leftOut: [
    { code: 'BD-3', title: 'Old', status: 'COMPLETE', why: 'already done' },
    { code: 'BD-5', title: 'The rug', status: 'PLANNED', why: 'waits for BD-6 (blocked)', waitsFor: ['BD-6'] },
  ],
};

describe('<BuildAllGsdControl>', () => {
  beforeEach(() => {
    startBuild.mockReset();
    startBuild.mockResolvedValue(({}));
    checkGsd.mockReset();
    checkGsd.mockImplementation(async (featureCode) => ({ featureCode, title: 'The desk' }));
    checkBuildAll.mockReset();
    checkBuildAll.mockResolvedValue(PLAN);
    notify.mockReset();
  });
  afterEach(() => { vi.clearAllMocks(); });

  it('opens the popover from the header trigger', () => {
    renderControl();
    expect(screen.queryByTestId('build-all-gsd-popover')).toBeNull();
    fireEvent.click(screen.getByTestId('build-all-gsd-trigger'));
    expect(screen.getByTestId('build-all-gsd-popover')).toBeTruthy();
  });

  it('Build all → shows the list, then dispatches exactly it (no featureCode)', async () => {
    renderControl();
    fireEvent.click(screen.getByTestId('build-all-gsd-trigger'));
    fireEvent.click(screen.getByTestId('build-all-submit'));

    // Confirm dialog appears; nothing dispatched until confirmed.
    await screen.findByText('Build these 2 features?');
    expect(startBuild).not.toHaveBeenCalled();
    expect(screen.getByText('Depends on BD-1')).toBeTruthy();
    const said = screen.getByTestId('build-all-list').textContent;
    expect(said).toMatch(/1\. BD-1 The desk.*2\. BD-4 The lamp \(already started\)/);
    expect(said).toMatch(/Left out:BD-3: already done.*BD-5: waits for BD-6 \(blocked\)/);

    fireEvent.click(screen.getByTestId('dialog-confirm'));

    await waitFor(() => expect(startBuild).toHaveBeenCalledTimes(1));
    expect(startBuild).toHaveBeenCalledWith({ mode: 'all', features: ['BD-1', 'BD-4'] });
  });

  // C9-G07-9: it said that nobody is asked, and then waited at every approval.
  it.each([
    [{ asked: ['design_gate', 'execute_merge'], given: [], judged: [] },
      'Each build waits for you at these approvals: Review Design, Accept the Code Changes. The next one starts when it has ended.'],
    [{ asked: ['ship_gate'], given: ['design_gate', 'plan_gate'], judged: [] },
      'Each build waits for you at these approvals: Approve for Ship. The next one starts when it has ended. Given automatically by the settings: Review Design, Review Plan.'],
    [{ asked: [], given: ['design_gate'], judged: [] }, 'Approvals inside these builds are given automatically. Nobody is asked.'],
    [{ asked: [], given: ['design_gate'], judged: ['own_check'] },
      'Decided from the result, and you are asked when it is not clear: own check. Given automatically by the settings: Review Design.'],
    [{ asked: [], given: [], judged: [] }, 'These builds have no approvals.'],
    [null, 'Which approvals these builds wait for could not be read. Be ready to be asked.'],
    [undefined, 'Which approvals these builds wait for could not be read. Be ready to be asked.'],
  ])('Build all says what the approvals really do: %j', async (approvals, words) => {
    checkBuildAll.mockResolvedValue({ ...PLAN, approvals });
    renderControl();
    fireEvent.click(screen.getByTestId('build-all-gsd-trigger'));
    fireEvent.click(screen.getByTestId('build-all-submit'));
    await screen.findByText('Build these 2 features?');
    expect(screen.getByTestId('build-all-approvals').textContent).toBe(words);
  });

  it('Build all with nothing to build, or a list that cannot be read → says so, no question', async () => {
    checkBuildAll.mockResolvedValueOnce({ order: [], leftOut: PLAN.leftOut.slice(0, 1) });
    renderControl();
    fireEvent.click(screen.getByTestId('build-all-gsd-trigger'));
    fireEvent.click(screen.getByTestId('build-all-submit'));
    await waitFor(() => expect(screen.getByTestId('build-all-gsd-error').textContent).toMatch(/Nothing to build/));
    checkBuildAll.mockResolvedValueOnce({ order: [], leftOut: PLAN.leftOut });
    fireEvent.click(screen.getByTestId('build-all-submit'));
    await waitFor(() => expect(screen.getByTestId('build-all-gsd-error').textContent).toMatch(/BD-5 waits for BD-6 \(blocked\)\./));
    checkBuildAll.mockRejectedValueOnce(new Error('The roadmap could not be read, so nothing was started.'));
    fireEvent.click(screen.getByTestId('build-all-submit'));
    await waitFor(() => expect(screen.getByTestId('build-all-gsd-error').textContent).toMatch(/could not be read/));
    expect(screen.queryByTestId('dialog-confirm')).toBeNull();
    expect(startBuild).not.toHaveBeenCalled();
  });

  it.each([
    ['legacy-order', /table order.*later builds stop/i],
    ['declared', /empty dependency list or an advisory link.*only required links/i],
  ])('explains the %s failure policy before a start', async (policy, reason) => {
    checkBuildAll.mockResolvedValueOnce({ ...PLAN, policy });
    renderControl();
    fireEvent.click(screen.getByTestId('build-all-gsd-trigger'));
    fireEvent.click(screen.getByTestId('build-all-submit'));
    expect(await screen.findByText(reason)).toBeTruthy();
    expect(startBuild).not.toHaveBeenCalled();
  });

  it('keeps a repairable cycle visible even when nothing can start', async () => {
    const why = 'Dependency cycle: EX-1 -> EX-2 -> EX-1';
    checkBuildAll.mockResolvedValueOnce({ order: [], leftOut: ['EX-1', 'EX-2'].map(code => ({ code, why, fault: true })) });
    renderControl();
    fireEvent.click(screen.getByTestId('build-all-gsd-trigger'));
    fireEvent.click(screen.getByTestId('build-all-submit'));
    expect((await screen.findByTestId('build-all-gsd-error')).textContent.split(why)).toHaveLength(2);
    expect(startBuild).not.toHaveBeenCalled();
  });

  it('Build all cancel → nothing dispatched', async () => {
    renderControl();
    fireEvent.click(screen.getByTestId('build-all-gsd-trigger'));
    fireEvent.click(screen.getByTestId('build-all-submit'));

    await screen.findByText('Build these 2 features?');
    fireEvent.click(screen.getByTestId('dialog-cancel'));

    await waitFor(() => expect(screen.queryByText('Build these 2 features?')).toBeNull());
    expect(startBuild).not.toHaveBeenCalled();
  });

  it('GSD with a code → asks once, then dispatches { featureCode, mode: "gsd" } (trimmed)', async () => {
    renderControl();
    fireEvent.click(screen.getByTestId('build-all-gsd-trigger'));
    fireEvent.change(screen.getByTestId('build-gsd-feature-input'), { target: { value: '  FOO-1  ' } });
    fireEvent.click(screen.getByTestId('build-gsd-submit'));

    await screen.findByText('Run GSD on FOO-1?');
    expect(screen.getByText(/The desk\. Agents work through all its tasks/)).toBeTruthy();
    expect(startBuild).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('dialog-confirm'));

    await waitFor(() => expect(startBuild).toHaveBeenCalledTimes(1));
    expect(startBuild).toHaveBeenCalledWith({ featureCode: 'FOO-1', mode: 'gsd' });
    expect(screen.queryByTestId('dialog-confirm')).toBeNull();
  });

  it('GSD cancel → nothing dispatched', async () => {
    renderControl();
    fireEvent.click(screen.getByTestId('build-all-gsd-trigger'));
    fireEvent.change(screen.getByTestId('build-gsd-feature-input'), { target: { value: 'FOO-1' } });
    fireEvent.click(screen.getByTestId('build-gsd-submit'));
    await screen.findByText('Run GSD on FOO-1?');
    fireEvent.click(screen.getByTestId('dialog-cancel'));
    await waitFor(() => expect(screen.queryByText('Run GSD on FOO-1?')).toBeNull());
    expect(startBuild).not.toHaveBeenCalled();
  });

  it('GSD with an unknown code → says so beside the field, no question, nothing dispatched', async () => {
    checkGsd.mockRejectedValueOnce(new Error('This project has no feature NOT-A-CODE. Nothing was started. Check the code.'));
    renderControl();
    fireEvent.click(screen.getByTestId('build-all-gsd-trigger'));
    fireEvent.change(screen.getByTestId('build-gsd-feature-input'), { target: { value: 'NOT-A-CODE' } });
    fireEvent.click(screen.getByTestId('build-gsd-submit'));
    await waitFor(() => expect(screen.getByTestId('build-all-gsd-error').textContent).toMatch(/no feature NOT-A-CODE/));
    expect(screen.queryByTestId('dialog-confirm')).toBeNull();
    expect(startBuild).not.toHaveBeenCalled();
  });

  it('a refusal after the question is still seen when the click closed the popover', async () => {
    startBuild.mockRejectedValueOnce(new Error('A build is already active'));
    renderControl();
    fireEvent.click(screen.getByTestId('build-all-gsd-trigger'));
    fireEvent.click(screen.getByTestId('build-all-submit'));
    const yes = await screen.findByTestId('dialog-confirm');
    fireEvent.mouseDown(yes);
    fireEvent.click(yes);
    await waitFor(() => expect(notify).toHaveBeenCalledWith('A build is already active', 'error'));
    expect(screen.queryByTestId('build-all-gsd-popover')).toBeNull();
  });

  it('GSD submit is disabled (and dispatches nothing) while the code is empty', () => {
    renderControl();
    fireEvent.click(screen.getByTestId('build-all-gsd-trigger'));
    expect(screen.getByTestId('build-gsd-submit').disabled).toBe(true);

    fireEvent.change(screen.getByTestId('build-gsd-feature-input'), { target: { value: 'X-1' } });
    expect(screen.getByTestId('build-gsd-submit').disabled).toBe(false);

    // Whitespace-only stays blocked.
    fireEvent.change(screen.getByTestId('build-gsd-feature-input'), { target: { value: '   ' } });
    expect(screen.getByTestId('build-gsd-submit').disabled).toBe(true);
    expect(startBuild).not.toHaveBeenCalled();
  });

  it('surfaces a server error (409) and keeps the popover open', async () => {
    const err = new Error('A build is already active');
    err.status = 409;
    startBuild.mockRejectedValueOnce(err);

    renderControl();
    fireEvent.click(screen.getByTestId('build-all-gsd-trigger'));
    fireEvent.change(screen.getByTestId('build-gsd-feature-input'), { target: { value: 'FOO-1' } });
    fireEvent.click(screen.getByTestId('build-gsd-submit'));
    fireEvent.click(await screen.findByTestId('dialog-confirm'));

    await waitFor(() => expect(screen.getByTestId('build-all-gsd-error').textContent).toMatch(/already active/i));
    expect(screen.getByTestId('build-all-gsd-popover')).toBeTruthy();
  });
});
