/**
 * COMP-ROOM-REVIEW 061, 101, B-VA: what a person reads about work under review. Expected answers: acceptance lines L1, L2,
 * L4 and L17. The answers used here meet the contract of the route.
 */
import React from 'react';
import { readFileSync } from 'node:fs';
import Ajv from 'ajv';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';

vi.mock('../../src/lib/wsFetch.js', () => ({ wsFetch: vi.fn() }));

import { wsFetch } from '../../src/lib/wsFetch.js';
import ReviewEvidence from '../../src/components/vision/ReviewEvidence.jsx';

const contract = JSON.parse(readFileSync('docs/features/COMP-ROOM-REVIEW/review-evidence-contract.json', 'utf8'));
const ajv = new Ajv({ allErrors: true });
ajv.addSchema(contract);
const meets = (part, body) => {
  const check = ajv.getSchema(`${contract.$id}#/definitions/${part}`);
  expect(check(body), JSON.stringify(check.errors)).toBe(true);
  return body;
};

const BASE = 'b'.repeat(40), ONE = '1'.repeat(40), TWO = '2'.repeat(40), AT = '2026-12-24T10:00:00.000Z';
const finding = { id: 'M1', severity: 'MEDIUM', state: 'open', words: 'M1 no test covers the filtered export' };
const review = (over = {}) => ({ by: 'astra', model: null, at: AT, verdict: 'findings', commits: { app: ONE }, version: 1, current: true,
  covers: true, basis: 'exact', replaced: false, rejected: false, findings: [finding], ...over });
const attempt = (over = {}) => ({ number: 1, at: AT, by: 'lead', state: 'not_started', repositories: [{ name: 'app', state: 'outstanding', branch: 'main', commit: null, at: null }], reported: [], ...over });
const version = (number, head, over = {}) => ({ number, commits: { app: head }, handedInAt: AT, authors: ['worker'], tests: [], attempts: [attempt()],
  repositories: [{ name: 'app', base: { commit: BASE, verified: true }, head: { commit: head, verified: true },
    files: { total: 1, rows: [{ change: 'added', path: 'out/export-filtered.csv' }] }, newer: null }],
  landing: { state: 'not_started', repositories: [] }, ...over });
const listed = (...versions) => versions.map(({ number, commits, handedInAt }) => ({ number, commits, handedInAt }));
const item = (over = {}) => ({ work: 'w-1', title: 'Filtered export', features: ['RD-4'], current: 1, versions: listed(version(1, ONE)), reviews: [review()],
  version: version(1, ONE), requiredTests: ['export-flow'], missing: [{ code: 'test_missing', name: 'export-flow', reason: 'No passing run is recorded for this version.' }],
  landed: false, severity: 'MEDIUM', ...over });
const answers = (...items) => meets('evidence', { featureCode: 'RD-4', recorded: true, items, more: 0 });
const reply = (body, status = 200) => wsFetch.mockResolvedValue({ ok: status < 400, status, json: async () => body });
const textOf = node => node.textContent;
const show = (props = { featureCode: 'RD-4' }) => render(<ReviewEvidence {...props} />);

describe('ReviewEvidence', () => {
  beforeEach(() => { wsFetch.mockReset(); vi.spyOn(console, 'warn').mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  it('L1: base, head, files, author, tests that ran and the missing one by name', async () => {
    reply(answers(item()));
    show();
    const work = await screen.findByTestId('review-work');
    for (const words of ['bbbbbbb', '1111111', 'out/export-filtered.csv', 'author worker', 'No test run is recorded for this version.'])
      expect(textOf(work)).toContain(words);
    expect(textOf(screen.getByTestId('review-missing'))).toContain('export-flow: No passing run is recorded for this version.');
    expect(wsFetch).toHaveBeenCalledWith('/api/review-evidence?featureCode=RD-4');
  });

  it('a name that several projects have says so instead of an unread record', async () => {
    reply({ error: 'RD-4 is in more than one project: api, engine. Name it with its project.', projects: ['api', 'engine'] }, 409);
    show();
    const panel = await screen.findByText(/Several projects have an item with this name: api, engine/);
    expect(textOf(panel)).toContain('not clear whose reviews');
    expect(screen.queryByText(/unavailable/)).toBeNull();
  });

  it('L2: a finding names its severity and the version it was made for', async () => {
    reply(answers(item()));
    show();
    const part = await screen.findByTestId('review-findings');
    expect(textOf(part)).toContain('astra on version 1 (1111111): findings');
    expect(textOf(screen.getByTestId('review-finding'))).toContain('MEDIUMM1 no test covers the filtered export · open');
    expect(screen.queryByText('Older version')).toBeNull();
  });

  it('L2: after a new head the old review reads as one of the old version', async () => {
    reply(answers(item({ current: 2, version: version(2, TWO), versions: listed(version(1, ONE), version(2, TWO)), severity: null,
      reviews: [review({ current: false, covers: false, basis: null })],
      missing: [{ code: 'review_missing', name: 'Independent review', reason: 'The recorded review is about an older version, not this one.' }] })));
    show();
    const part = await screen.findByTestId('review-findings');
    expect(textOf(part)).toContain('Older version');
    expect(textOf(part)).toContain('This says nothing about the current version.');
    expect(textOf(part)).toContain('open when it was reviewed');
    expect(textOf(screen.getByTestId('review-missing'))).toContain('Independent review');
  });

  it('a record that cannot be read is unavailable, and an unknown answer shape is not an empty list', async () => {
    reply({ unavailable: true, error: 'x' }, 503);
    const { unmount } = show();
    expect(await screen.findByText(/Reviews and landings are unavailable/)).toBeTruthy();
    unmount();
    reply({ scope: 'project', findings: [] });
    show();
    expect(await screen.findByText(/Reviews and landings are unavailable/)).toBeTruthy();
  });

  it('nothing recorded reads as unknown, never as nothing changed or nothing found', async () => {
    reply(meets('evidence', { featureCode: null, recorded: false, items: [], more: 0 }));
    const { unmount } = show({});
    expect(textOf(await screen.findByText(/no work record of its own/))).toContain('under review is unknown here');
    expect(document.body.textContent).not.toContain('what landed is unknown'); // Monitor and Day may count a landing from another record
    unmount();
    reply(answers());
    show();
    expect(textOf(await screen.findByText(/has nothing for RD-4/))).toContain('its reviews are unknown here');
  });

  it('unconfirmed commits, files, authors and tests say so', async () => {
    const odd = version(1, ONE, { authors: null });
    odd.repositories[0] = { ...odd.repositories[0], head: { commit: ONE, verified: false }, files: null };
    reply(answers(item({ version: odd, reviews: [], requiredTests: [], missing: [], severity: null })));
    show();
    const work = await screen.findByTestId('review-work');
    for (const words of ['Not verified', 'Changed files unknown', 'author unknown', 'nothing is known about findings', 'This project names no required tests'])
      expect(textOf(work)).toContain(words);
  });

  it('L17: the landed commit and its attempts, and a landing is not called deployed', async () => {
    const done = attempt({ number: 2, state: 'landed', repositories: [{ name: 'app', state: 'succeeded', branch: 'main', commit: ONE, at: AT }] });
    const refused = attempt({ state: 'not_landed', repositories: [{ name: 'app', state: 'refused', branch: 'main', commit: null, at: AT }] });
    reply(answers(item({ landed: true, missing: [], version: version(1, ONE, { attempts: [refused, done], landing: { state: 'landed', repositories: done.repositories } }) })));
    show();
    const landing = await screen.findByTestId('review-landing');
    expect(within(landing).getAllByTestId('review-attempt').map(row => row.textContent)).toEqual([
      expect.stringContaining('Attempt 1: did not land'), expect.stringContaining('app: on the branch, main, commit 1111111')]);
    expect(textOf(landing)).toContain('It does not say that it is deployed.');
    expect(screen.queryByTestId('review-missing-list')).toBeNull();
  });

  it('L1: a landed version still names the required tests without a passing run', async () => {
    reply(answers(item({ landed: true, version: version(1, ONE, { landing: { state: 'landed', repositories: [] } }) })));
    show();
    const missing = await screen.findByTestId('review-missing-list');
    expect(textOf(missing)).toContain('Required, without a passing run');
    expect(textOf(missing)).toContain('export-flow');
    expect(textOf(screen.getByTestId('review-work'))).toContain('Landed, 1 required test without a passing run');
  });

  it('061: all open work keeps the order of the answer and says what is not listed', async () => {
    reply(meets('evidence', { featureCode: null, recorded: true, more: 3, items: [item({ work: 'w-2', title: 'Severe', severity: 'HIGH' }), item()] }));
    show({});
    const works = await screen.findAllByTestId('review-work');
    expect(works.map(w => w.querySelector('summary').textContent)).toEqual([expect.stringContaining('HIGHSevere'), expect.stringContaining('MEDIUMFiltered export')]);
    expect(works.map(w => w.open)).toEqual([true, false]);
    expect(screen.getByText(/3 more are not listed/)).toBeTruthy();
  });

  it('101: two versions side by side, each with its own commits, files and evidence', async () => {
    const one = version(1, ONE), two = version(2, TWO, { tests: [{ name: 'export-flow', kind: 'flow', passed: true, at: AT }] });
    const comparison = meets('comparison', { work: 'w-1', from: { ...one, reviews: [review({ current: false })] }, to: { ...two, reviews: [] },
      between: [{ name: 'app', files: { total: 1, rows: [{ change: 'added', path: 'test/export.test.js' }] } }] });
    const list = answers(item({ current: 2, version: two, versions: listed(one, two) }));
    wsFetch.mockImplementation(async url => ({ ok: true, status: 200, json: async () => url.includes('/compare') ? comparison : list }));
    show();
    fireEvent.click(await screen.findByText('Compare two versions'));
    const old = await screen.findByTestId('compare-version-1');
    expect(wsFetch).toHaveBeenCalledWith('/api/review-evidence/compare?work=w-1&from=1&to=2');
    expect(textOf(screen.getByTestId('version-compare'))).toContain('Files that differ between version 1 and version 2app1 changed fileadded test/export.test.js');
    expect(textOf(old)).toContain('M1 no test covers the filtered export');
    expect(textOf(screen.getByTestId('compare-version-2'))).toContain('No review was made for this version.');
    expect(textOf(screen.getByTestId('compare-version-2'))).toContain('export-flow: passed');
  });
});
