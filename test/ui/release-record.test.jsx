/**
 * COMP-ROOM-REVIEW B-RV, COMP-ROOM-ACCEPTANCE A11 (T6, T9, T12, G1, G2): what a person reads about each exact version. The
 * answers used here meet the contract of the route.
 */
import React from 'react';
import { readFileSync } from 'node:fs';
import Ajv from 'ajv';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';

vi.mock('../../src/lib/wsFetch.js', () => ({ wsFetch: vi.fn(), getWorkspaceId: () => 'ws' }));

import { wsFetch } from '../../src/lib/wsFetch.js';
import ReleaseRecord from '../../src/components/build/ReleaseRecord.jsx';

const contract = JSON.parse(readFileSync('docs/features/COMP-ROOM-REVIEW/release-record-contract.json', 'utf8'));
const ajv = new Ajv({ allErrors: true, allowUnionTypes: true });
ajv.addSchema(contract);
const check = ajv.getSchema(`${contract.$id}#/definitions/record`);

const ONE = '1'.repeat(40), TWO = '2'.repeat(40), AT = '2026-12-24T10:00:00.000Z', HERE = 'This computer';
const STEPS = ['reviewed', 'checks', 'merged', 'packed', 'installed', 'served', 'deployed', 'read_back', 'rolled_back'];
const entry = (over = {}) => ({ result: 'passed', basis: 'evidence', at: AT, by: 'Compose', environment: HERE, local: false, note: null, to: null, receipt: null, about: 'package', ...over });
const steps = (known = {}) => STEPS.map(step => ({ step, state: 'not_recorded', entries: [], ...known[step] }));
const version = (commit, over = {}) => ({ id: 'release:app:' + commit, version: '1.0.0', commit, uncommitted: false, fingerprint: commit[0].repeat(64), running: false, steps: steps(), ...over });
const reply = (packages, running = null) => {
  const body = { workspaceId: 'ws', running, here: HERE, packages };
  expect(check(body), JSON.stringify(check.errors)).toBe(true);
  wsFetch.mockResolvedValue({ ok: true, status: 200, json: async () => body });
};
const group = (versions, goBackTo = null, over = {}) => ({ name: '@example/app', versions, more: 0, goBackTo, inUse: versions.find(v => v.running)?.id ?? null, candidate: versions[0]?.id ?? null, ...over });

describe('ReleaseRecord', () => {
  beforeEach(() => { wsFetch.mockReset(); vi.spyOn(console, 'warn').mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  it('T6: names every step and says which ones nobody recorded', async () => {
    reply([group([version(TWO, { steps: steps({ packed: { state: 'recorded', entries: [entry()] } }) })])]);
    render(<ReleaseRecord />);
    const row = await screen.findByTestId('release-version');
    for (const name of ['Reviewed', 'Checks', 'Merged', 'Packed', 'Installed', 'Served', 'Deployed', 'Read back', 'Rolled back']) expect(within(row).getByText(name)).toBeTruthy();
    expect(within(row).getAllByText('Not recorded')).toHaveLength(8);
    expect(within(row).getByTestId('release-step-deployed').disabled).toBe(true);
    expect(row.textContent).toContain('commit 2222222');
    expect(row.textContent).toContain('package 222222222222');
  });

  it('T9: a failure stays readable beside the later success, and its receipt opens', async () => {
    const failed = entry({ result: 'failed', note: 'It runs version 1.0.0, commit 1111111, package 111111111111.', receipt: { address: 'app.example.test', commit: ONE } });
    reply([group([version(TWO, { steps: steps({ read_back: { state: 'recorded', entries: [entry(), failed] } }) })])]);
    render(<ReleaseRecord />);
    const button = await screen.findByTestId('release-step-read_back');
    expect(button.textContent).toContain('Answered as expected, failed before');
    fireEvent.click(button);
    const [good, bad] = screen.getAllByTestId('release-entry');
    expect(good.textContent).toContain('Answered as expected');
    expect(bad.textContent).toContain('Not the expected version');
    expect(bad.textContent).toContain('commit 1111111');
    expect(within(bad).getByTestId('release-receipt').textContent).toContain('app.example.test');
  });

  it('T12: a claim and a run on this computer are not called a deployment', async () => {
    reply([group([version(TWO, { steps: steps({ deployed: { state: 'only_here', entries: [entry({ local: true })] }, served: { state: 'claimed', entries: [entry({ basis: 'claim', at: null })] } }) })])]);
    render(<ReleaseRecord />);
    const deployed = await screen.findByTestId('release-step-deployed');
    expect(deployed.textContent).toContain('Only on this computer');
    fireEvent.click(deployed);
    expect(screen.getByTestId('release-entry').textContent).toContain('Not a real deployment');
    fireEvent.click(screen.getByTestId('release-step-served'));
    expect(screen.getByTestId('release-entry').textContent).toMatch(/Claimed: done.*time unknown.*There is no receipt for this/);
  });

  it('G1, G2: which version answers and which one can be gone back to, with no button that does it', async () => {
    const running = { package: '@example/app', version: '1.0.0', commit: TWO, uncommitted: false, fingerprint: '2'.repeat(64), source: 'package' };
    reply([group([version(TWO, { running: true }), version(ONE)], { id: 'release:app:' + ONE, version: '1.0.0', commit: ONE, environment: HERE, lastSeen: AT, packageFile: 'gone' })], running);
    render(<ReleaseRecord />);
    expect((await screen.findByTestId('release-running')).textContent).toBe('Compose answers here as Version 1.0.0, commit 2222222, package 222222222222.');
    const [now, earlier] = screen.getAllByTestId('release-version');
    expect(now.textContent).toContain('Running now');
    expect(earlier.textContent).not.toContain('Running now');
    expect(screen.getByTestId('release-go-back').textContent).toMatch(/Version 1\.0\.0, commit 1111111\. Last seen working on this computer.*no longer there/);
    expect(screen.queryAllByRole('button').map(b => b.textContent).join()).not.toMatch(/deploy now|publish|roll back now/i);
  });

  it('a version that was gone back from is not called the current candidate, until it runs again', async () => {
    const back = steps({ rolled_back: { state: 'recorded', entries: [entry({ to: { version: '1.0.0', commit: ONE } })] } });
    reply([group([version(TWO, { steps: back }), version(ONE, { running: true })])]);
    render(<ReleaseRecord />);
    const [newest] = await screen.findAllByTestId('release-version');
    expect(newest.textContent).toContain('Newest version, gone back from');
    expect(newest.textContent).not.toContain('Current candidate');
    cleanup();
    reply([group([version(TWO, { steps: back, running: true }), version(ONE)])]);
    render(<ReleaseRecord />);
    expect((await screen.findAllByTestId('release-version'))[0].textContent).toContain('Current candidate');
  });

  it('A11-Nb: the version in use is named, an older one that was only checked again is no candidate', async () => {
    const claimed = steps({ rolled_back: { state: 'claimed', entries: [entry({ basis: 'claim', at: null })] } });
    reply([group([version(TWO), version(ONE)], null, { inUse: 'release:app:' + ONE, candidate: null })]);
    render(<ReleaseRecord />);
    const [checked, served] = await screen.findAllByTestId('release-version');
    expect(checked.textContent).not.toMatch(/Current candidate|In use/);
    expect(served.textContent).toContain('In use');
    cleanup();
    reply([group([version(TWO, { steps: claimed }), version(ONE)], null, { inUse: 'release:app:' + ONE })]);
    render(<ReleaseRecord />);
    expect((await screen.findAllByTestId('release-version'))[0].textContent).toContain('Newest version, gone back from');
  });

  it('a claimed failure reads as one, alone and beside evidence of a success', async () => {
    const claim = entry({ result: 'failed', basis: 'claim' });
    reply([group([version(TWO, { steps: steps({
      checks: { state: 'claimed', entries: [claim] }, served: { state: 'claimed', entries: [entry({ basis: 'claim' }), claim] }, read_back: { state: 'recorded', entries: [claim, entry()] },
    }) })])]);
    render(<ReleaseRecord />);
    expect((await screen.findByTestId('release-step-checks')).textContent).toContain('Claimed failed, no receipt');
    expect(screen.getByTestId('release-step-served').textContent).toContain('Claimed, no receipt, failed before');
    expect(screen.getByTestId('release-step-read_back').textContent).toContain('Answered as expected, a failure is claimed');
  });

  it('says so when nobody knows whether a package holds changes its commit does not have (C12)', async () => {
    reply([group([version(TWO, { uncommitted: null })])]);
    render(<ReleaseRecord />);
    expect((await screen.findByTestId('release-version')).textContent).toContain('commit 2222222, unknown if with other changes');
  });

  it('says unknown and unavailable, never an empty success', async () => {
    reply([group([version(null ?? TWO, { version: null, commit: null, fingerprint: null })])]);
    render(<ReleaseRecord />);
    expect((await screen.findByTestId('release-version')).textContent).toMatch(/Version unknown.*commit unknown.*no package recorded/);
    expect(screen.getByTestId('release-go-back').textContent).toContain('not known');
    cleanup();
    wsFetch.mockResolvedValue({ ok: false, status: 503, json: async () => ({ unavailable: true, error: 'x' }) });
    render(<ReleaseRecord />);
    expect(await screen.findByText(/The release record is unavailable/)).toBeTruthy();
  });
});
