// COMP-V21-3: both pages show each destination on its own and only what is proved to be in a package.
import React from 'react';
import { readFileSync } from 'node:fs';
import Ajv from 'ajv';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';

vi.mock('../../src/lib/wsFetch.js', () => ({ wsFetch: vi.fn(), getWorkspaceId: () => 'ws' }));

import { wsFetch } from '../../src/lib/wsFetch.js';
import ReleaseRecord from '../../src/components/build/ReleaseRecord.jsx';
import { ReleaseLookup, ReleaseReading } from '../../src/overview/ReleaseLookup.jsx';
import { resultWords } from '../../src/lib/releaseWords.js';
import { readPackages } from '../../src/overview/monitor/releaseReading.js';

const contract = JSON.parse(readFileSync('docs/features/COMP-ROOM-REVIEW/release-record-contract.json', 'utf8'));
const ajv = new Ajv({ allErrors: true, allowUnionTypes: true });
ajv.addSchema(contract);
const meets = ajv.getSchema(`${contract.$id}#/definitions/record`);

const COMMIT = '2'.repeat(40), PRINT = 'a'.repeat(64), SUM = 'b'.repeat(64), AT = '2026-12-24T10:00:00.000Z';
const STEPS = ['reviewed', 'checks', 'merged', 'packed', 'installed', 'served', 'deployed', 'read_back', 'rolled_back'];
const AT_DESTINATION = STEPS.slice(4);
const entry = (over = {}) => ({ result: 'passed', basis: 'evidence', at: AT, by: 'reader', environment: null, local: false, note: null, to: null, receipt: null, about: 'package', ...over });
const proof = (over = {}) => ({ schema: 'compose/release-items/1', workspace: 'ws', project: 'shop', version: '2.1.0', commit: COMMIT, checksum: SUM, fingerprint: PRINT,
  items: [{ feature: 'EXPORT', revision: 'c'.repeat(64), work: 'W-1', workVersion: 1, repository: 'shop', reviewed: COMMIT, landed: COMMIT }], ...over });
const packedWith = (itemization) => entry({ receipt: { version: '2.1.0', commit: COMMIT, fingerprint: PRINT, checksum: SUM, ...(itemization ? { itemization } : {}) } });

const place = (environment, known) => ({ environment, steps: AT_DESTINATION.map((step) => ({ step, state: 'not_recorded', attribution: 'missing', failures: 0, entries: [], ...known[step] })) });
const failedThere = place('old.example.test', { read_back: { state: 'failed', attribution: 'package', failures: 1,
  entries: [entry({ result: 'failed', environment: 'old.example.test', receipt: { address: 'old.example.test/version', commit: COMMIT } })] } });
const goodThere = place('new.example.test', {
  deployed: { state: 'recorded', attribution: 'commit', entries: [entry({ about: 'commit', environment: 'new.example.test' })] },
  read_back: { state: 'recorded', attribution: 'package', entries: [entry({ environment: 'new.example.test' })] } });
const unreadThere = place('edge.example.test', { deployed: { state: 'recorded', attribution: 'package', entries: [entry({ environment: 'edge.example.test' })] } });

function version({ itemization = proof(), destinations = [failedThere, goodThere, unreadThere] } = {}) {
  const pooled = { packed: { state: 'recorded', entries: [packedWith(itemization)] },
    deployed: { state: 'recorded', entries: [entry({ about: 'commit' }), entry()] },
    read_back: { state: 'failed', entries: [entry(), entry({ result: 'failed' })] } };
  return { id: 'release:app:1', version: '2.1.0', commit: COMMIT, uncommitted: false, fingerprint: PRINT, running: false,
    steps: STEPS.map((step) => ({ step, state: 'not_recorded', entries: [], ...pooled[step] })), ...(destinations ? { destinations } : {}) };
}

function answer(row) {
  const body = { workspaceId: 'ws', running: null, here: 'This computer',
    packages: [{ name: 'app', versions: [row], more: 0, goBackTo: null, inUse: null, candidate: row.id }] };
  expect(meets(body), JSON.stringify(meets.errors)).toBe(true);
  return body;
}
const serve = (body) => wsFetch.mockResolvedValue({ ok: true, status: 200, json: async () => body });

const row = (project, title) => ({ id: project + ':EXPORT', code: 'EXPORT', project, product: project, title, status: 'COMPLETE', versionTags: ['2.1'] });
const roadmap = { status: 'ready', project: 'shop', features: [row('shop', 'Invoice download'), row('desk', 'Request export')] };
const open = (item) => { render(<ReleaseReading workspaceId="ws" roadmap={roadmap} packages={answer(item).packages} />); return screen.getByRole('region', { name: 'Package records' }); };

beforeEach(() => { wsFetch.mockReset(); vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function commitNotPackage() {
  const result = version({ itemization: null });
  for (const step of result.steps) {
    if (!['reviewed', 'checks', 'merged'].includes(step.step)) continue;
    step.state = 'recorded';
    step.entries = [entry({ about: 'commit' })];
  }
  return result;
}

describe('Releases lookup', () => {
  it('distinguishes source review, checks and merge from proof about the package', () => {
    const records = open(commitNotPackage());
    for (const name of ['Reviewed', 'Checks', 'Merged']) {
      expect(within(records).getByText(name).parentElement.textContent).toContain('Commit only');
    }
    expect(within(records).getByText('Packed').parentElement.textContent).not.toContain('Commit only');
  });

  it('asks for the destinations', () => {
    serve(answer(version()));
    render(<ReleaseLookup workspaceId="ws" origin="ws" roadmap={roadmap} />);
    expect(wsFetch.mock.calls[0][0]).toBe('/api/release-record?destinations=1');
  });

  it('keeps a failure, a success and a missing read back apart', () => {
    const records = open(version());
    const line = (text) => within(records).getByText((_, el) => el.tagName === 'SPAN' && el.textContent === text).parentElement.textContent;
    expect(line('Read back at old.example.test')).toContain('Failed');
    expect(line('Read back at new.example.test')).toContain('Answered as expected');
    expect(line('Deployed at new.example.test')).toContain('Recorded · Commit only');
    expect(line('Read back at edge.example.test')).toContain('Not recorded');
    expect(line('Read back')).toBe('Read backFailed');
    expect(line('Deployed')).toContain('Commit only');
    expect(line('Deployed')).not.toContain('2026');
  });

  it('opens the attempts of one destination with their target and receipt', () => {
    const records = open(version());
    const button = within(records).getByRole('button', { name: 'Show attempts at old.example.test' });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(button);
    const list = within(records).getByRole('list', { name: 'Attempts at old.example.test' });
    expect(list.textContent).toContain('Not the expected version');
    expect(list.textContent).toContain('commit 2222222');
    expect(list.textContent).toContain('old.example.test/version');
    // Any other failure is said as what failed, never as another version.
    const receipt = { address: 'old.example.test/orders', command: 'npm run walk', line: '1 failed', commit: COMMIT };
    const said = (more) => resultWords('read_back', entry({ result: 'failed', ...more }));
    expect([said({ check: 'workflow', receipt }), said({ check: 'sign_in', receipt }), said({ check: 'health', receipt: { address: 'old.example.test' } })])
      .toEqual(['Workflow: Failed', 'Sign-in: Failed', 'Health check: Failed']);
    expect(said({ check: 'health', receipt: { address: 'old.example.test', commit: '1'.repeat(40) } })).toBe('Health check: Not the expected version');
    expect(resultWords('read_back', entry({ check: 'workflow' }))).toBe('Workflow: Passed');
  });

  it('names what is proved by project, and the product selector follows that project', () => {
    const records = open(version());
    const proved = () => within(records).queryByRole('list', { name: 'Changes proved in this package' });
    expect(proved().textContent).toContain('Invoice download');
    expect(proved().textContent).not.toContain('Request export');
    expect(records.textContent).toContain('Other changes are unknown');
    expect(screen.getByText(/lists only the changes proved/)).toBeTruthy();
    fireEvent.change(screen.getByRole('combobox', { name: 'Roadmap product' }), { target: { value: 'desk' } });
    expect(proved().textContent).toBe('');
    expect(records.textContent).toContain('1 proved change is of another product');
  });

  it('names the files no listed review covers, and says nothing of them when nobody looked', () => {
    const records = open(version({ itemization: proof({ others: { total: 3, names: ['bin/a.js', 'late.js'] } }) }));
    expect(records.textContent).toContain('3 other files in this package, not covered by a review listed here');
    expect(records.textContent).toContain('late.js');
    cleanup();
    expect(open(version()).textContent).not.toContain('not covered by a review');
  });

  it.each([
    ['no saved list', null, 'Contents unknown'],
    ['a list of another workspace', proof({ workspace: 'other' }), 'does not match this package record'],
    ['a list of another package with the same version number', proof({ fingerprint: 'd'.repeat(64) }), 'does not match this package record'],
  ])('claims nothing with %s', (_, itemization, words) => {
    const records = open(version({ itemization }));
    expect(records.textContent).toContain(words);
    expect(records.textContent).not.toContain('Invoice download');
    expect(screen.getByText(/don’t list the changes inside/)).toBeTruthy();
  });

  it.each([
    ['null destination', [null]],
    ['empty steps', [{ ...failedThere, steps: [] }]],
    ['missing environment', [{ steps: failedThere.steps }]],
    ['repeated destination', [failedThere, failedThere]],
    ['repeated step', [{ ...failedThere, steps: Array(5).fill(failedThere.steps[0]) }]],
    ['different destination on an attempt', [{ ...failedThere, environment: 'another.example.test' }]],
    ['invalid attribution', [{ ...goodThere, steps: goodThere.steps.map(s => ({ ...s, attribution: '??' })) }]],
    ['invalid receipt', [{ ...failedThere, steps: failedThere.steps.map(s => ({ ...s,
      entries: s.entries.map(e => ({ ...e, receipt: { commit: 3 } })) })) }]],
  ])('rejects %s instead of displaying a partial record', (_, destinations) => {
    const body = answer(version());
    body.packages[0].versions[0].destinations = destinations;
    expect(readPackages(body, 'ws')).toBeNull();
  });

  it('reads a broken breakdown as no reading, and an answer without one as before', () => {
    const body = answer(version({ destinations: null }));
    expect(readPackages(body, 'ws')).toHaveLength(1);
    body.packages[0].versions[0].destinations = [{ environment: 'x' }];
    expect(readPackages(body, 'ws')).toBeNull();
  });
});

describe('what was tried, and what came back after a rollback', () => {
  const at = (check, over = {}) => entry({ check, environment: 'app.example.test', ...over });
  const tried = place('app.example.test', { read_back: { state: 'failed', attribution: 'package', failures: 1, entries: [at('health'), at('sign_in', { result: 'failed' })] } });
  const back = (recheck) => place('back.example.test', { rolled_back: { state: 'recorded', attribution: 'package', entries: [entry({ environment: 'back.example.test',
    to: { version: '2.0.0', commit: '1'.repeat(40), fingerprint: 'e'.repeat(64) }, ...(recheck ? { recheck } : {}) })] } });

  // Deployed again after its workflow passed: that pass is said as one of before.
  const again = place('again.example.test', { deployed: { state: 'recorded', attribution: 'package', entries: [entry({ environment: 'again.example.test' })] },
    read_back: { state: 'not_recorded', attribution: 'missing', entries: [at('workflow', { environment: 'again.example.test', earlier: true })] } });

  it.each([
    ['no check after it', { state: 'missing', at: null }, 'Not known to be restored. The workflow was not checked again.'],
    ['a failed one', { state: 'failed', at: AT }, 'Not restored.'],
    ['a workflow that passed', { state: 'passed', at: AT }, 'Restored. The workflow passed there again'],
    ['a reading from before this was recorded', null, 'Unknown if the workflow was checked again.'],
  ])('both views name each check, and the restored build with %s', async (_, recheck, words) => {
    const row = version({ destinations: [tried, back(recheck), again] });
    const says = (text) => ['Health check: passed', 'Sign-in: failed', 'Workflow: not checked', 'Workflow: passed before the latest deployment, not checked since', 'have to be tried on the live system',
      'Went back to version 2.0.0, commit 1111111, package eeeeeee', words].forEach((part) => expect(text).toContain(part));
    const records = open(row);
    const closed = records.querySelector('summary').textContent;
    expect(closed).toContain('Failed at app.example.test: Sign-in');
    expect(closed).toContain('Rolled back at back.example.test');
    says(records.textContent);
    expect(records.textContent).toMatch(/Not recorded: [^.]*Published/);
    cleanup();
    serve(answer(row));
    render(<ReleaseRecord />);
    says((await screen.findByTestId('release-tried')).textContent);
  });
});

describe('Release record', () => {
  it('names the reviewed commit separately from the artifact in the summary and receipt', async () => {
    serve(answer(commitNotPackage()));
    render(<ReleaseRecord />);
    const version = await screen.findByTestId('release-version');
    for (const stage of ['reviewed', 'checks', 'merged']) {
      const step = within(version).getByTestId('release-step-' + stage);
      expect(step.textContent).toContain('Commit only');
      fireEvent.click(step);
      expect(within(version).getByTestId('release-entry').textContent).toContain('the commit');
    }
    expect(within(version).getByTestId('release-step-packed').textContent).not.toContain('Commit only');
  });

  it('lists each destination and what is proved to be inside', async () => {
    serve(answer(version()));
    render(<ReleaseRecord />);
    const places = await screen.findAllByTestId('release-destination');
    expect(places.map((p) => p.textContent)).toEqual([
      'old.example.test · Read back: Failed',
      'new.example.test · Deployed: Recorded · Commit only, Read back: Answered as expected',
      'edge.example.test · Deployed: Recorded, Read back: Not recorded',
    ]);
    expect(screen.getByTestId('release-contents').textContent).toContain('EXPORT · shop');
    expect(wsFetch.mock.calls[0][0]).toBe('/api/release-record?destinations=1');
  });

  it('rejects a receipt and package that agree with each other but belong to another open project', async () => {
    const body = answer(version({ itemization: proof({ workspace: 'other' }) }));
    body.workspaceId = 'other';
    serve(body);
    render(<ReleaseRecord />);
    expect(await screen.findByText(/release record is unavailable/)).toBeTruthy();
    expect(screen.queryByText('Proved in this package')).toBeNull();
  });

  it('says the record is unavailable when the breakdown is broken', async () => {
    const body = answer(version());
    body.packages[0].versions[0].destinations = 'none';
    serve(body);
    render(<ReleaseRecord />);
    expect(await screen.findByText(/release record is unavailable/)).toBeTruthy();
  });
});

describe('parts of a change that spans repositories', () => {
  const item = (parts) => ({ feature: 'EXPORT', revision: 'c'.repeat(64), work: 'W-1', workVersion: 1, repository: 'shop', reviewed: COMMIT, landed: COMMIT, ...(parts ? { parts } : {}) });

  it.each([
    ['one half of two', { verified: 1, total: 2 }, '1 of 2 parts verified'],
    ['a single part', { verified: 1, total: 1 }, '1 of 1 part verified'],
    ['a list saved before parts were counted', null, 'parts of the whole work unknown'],
  ])('both views say it for %s', async (_, parts, words) => {
    const row = version({ itemization: proof({ items: [item(parts)] }) });
    const records = open(row);
    expect(within(records).getByRole('list', { name: 'Changes proved in this package' }).textContent).toContain(words);
    cleanup();
    serve(answer(row));
    render(<ReleaseRecord />);
    expect((await screen.findByTestId('release-contents')).textContent).toContain(words);
  });
});

describe('an approval as it stands now', () => {
  const now = (state) => ({ ...version(), ...(state ? { approvals: [{ work: 'W-1', workVersion: 1, state }] } : {}) });

  it.each([
    ['a withdrawn approval', 'withdrawn', 'Approval withdrawn since this package was recorded'],
    ['an approval that cannot be checked', 'unknown', 'Approval cannot be checked now'],
    ['a standing approval', 'standing', null],
    ['a reading without the field', null, null],
  ])('both views show %s apart from the proof', async (_, state, words) => {
    const check = text => {
      expect(text).toContain('parts of the whole work unknown');
      if (words) expect(text).toContain(words);
      else expect(text).not.toContain('Approval');
    };
    const records = open(now(state));
    check(within(records).getByRole('list', { name: 'Changes proved in this package' }).textContent);
    cleanup();
    serve(answer(now(state)));
    render(<ReleaseRecord />);
    check((await screen.findByTestId('release-contents')).textContent);
  });

  it('refuses a reading whose approvals are broken rather than showing no flag', () => {
    const body = answer(now('withdrawn'));
    body.packages[0].versions[0].approvals = [{ work: 'W-1' }];
    expect(readPackages(body, 'ws')).toBeNull();
  });
});
