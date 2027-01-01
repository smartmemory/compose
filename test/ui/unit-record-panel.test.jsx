/**
 * COMP-UNIT-RECORD-PANEL-1: the record shown in the block panel (UnitRecord.jsx). The record has the shape of the route's output for
 * LEMON-CELLAR-FLOWER-LADDER-1 (only the fields drawn); fetch is stubbed per test. Where the viewer sits and
 * the scroll it takes: test/ui/usab-s8-viewer-top.test.jsx.
 */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import UnitRecord, { UnitRecordView } from '../../src/components/cockpit/ops/looks/UnitRecord.jsx';

const SGT = 480;
const RECORD = {
  id: 'LEMON-CELLAR-FLOWER-LADDER-1', lane: 'fixes-lead', step: 'review', stampRow: true,
  why: { text: 'land refused on core: own-tests-failed', since: Date.parse('2026-12-01T04:13:46Z'), source: 'land outcomes', step: 'review' },
  waitsOn: [],
  verdicts: {
    review: { count: 2, line: 'VERDICT: FINDINGS HIGH=2 MEDIUM=0 LOW=1', file: 'review-r1.md', withoutVerdict: ['review-brief.md'] },
    report: { count: 2, line: 'VERDICT: READY TO LAND core-main c24e70966eccb71ca4350da2c712cd8abcb7a887', file: 'report-land.md', withoutVerdict: [] },
    verdict: { count: 0, line: null, file: null, withoutVerdict: [] },
  },
  events: [
    { t: Date.parse('2026-12-01T04:16:00Z'), what: 'owner-chat: two Codex re-reviews launched', source: 'ledger', ref: 'ledger.md:490' },
    { t: Date.parse('2026-12-01T04:13:46Z'), what: 'land refused on core: own-tests-failed', source: 'land' },
    { t: Date.parse('2026-12-01T02:32:59Z'), what: 'job job-11-sonnet started (author)', source: 'job' },
  ],
  job: { label: 'job-11-sonnet', session: 'owner-chat', startedAt: Date.parse('2026-12-01T02:32:59Z'), endedAt: 1796093373000, status: 'ended 0', exitFrom: 'exit file' },
  jobCount: 1, wave: null,
  files: [{ name: 'brief.md', kind: 'brief', size: 9000 }, { name: 'report.md', kind: 'report', size: 300 * 1024 }, { name: 'review-r1.md', kind: 'review', size: 4000 }],
  sources: { stamps: 'ok', 'land outcomes': 'ok', 'unit folder': 'ok', ledger: 'ok' },
};
const json = (body, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('UnitRecordView', () => {
  it('says why, since when (not today), the job, both verdicts and the last events with sources', () => {
    render(<UnitRecordView record={RECORD} offsetMin={SGT} />);
    const why = screen.getByTestId('unit-record-why').textContent;
    expect(why).toContain('land refused on core: own-tests-failed (land outcomes)');
    expect(why).toContain('step: review · lane fixes-lead · since 2026-12-01 12:13');
    expect(screen.getByTestId('unit-record-waits').textContent).toBe('waits on: nothing recorded');
    expect(screen.getByTestId('unit-record-job').textContent).toContain('job-11-sonnet ended 0 · owner-chat · started 2026-12-01 10:32');
    const v = screen.getByTestId('unit-record-verdicts').textContent;
    expect(v).toContain('review: VERDICT: FINDINGS HIGH=2 MEDIUM=0 LOW=1 (review-r1.md)');
    expect(v).toContain('report: VERDICT: READY TO LAND core-main');
    const ev = screen.getByTestId('unit-record-events').textContent;
    expect(ev).toContain('2026-12-01 12:16 owner-chat: two Codex re-reviews launched [ledger.md:490]');
    expect(ev.indexOf('12:16')).toBeLessThan(ev.indexOf('10:32'));
    expect(screen.queryByTestId('unit-record-faults')).toBeNull();
  });

  it('A02-N6: with an unreadable brief what the unit waits on is unknown, not nothing', () => {
    render(<UnitRecordView record={{ ...RECORD, sources: { ...RECORD.sources, wave: 'unreadable (the brief could not be read)' } }} offsetMin={SGT} />);
    expect(screen.getByTestId('unit-record-waits').textContent).toBe('waits on: not known, the brief could not be read');
  });

  it('no review, no job, no stamp row and a failed source each say so', () => {
    const r = { ...RECORD, step: null, stampRow: false, lane: null, job: null, jobCount: 0, events: [], files: [],
      why: { text: 'no reason recorded', since: null, source: null },
      verdicts: { review: { count: 0, line: null, file: null, withoutVerdict: [] }, report: { count: 1, line: null, file: null, withoutVerdict: ['report.md'] } },
      sources: { stamps: 'ok', ledger: 'unreadable (EACCES)', 'unit folder': 'not found' } };
    render(<UnitRecordView record={r} offsetMin={SGT} />);
    expect(screen.getByTestId('unit-record-why').textContent).toContain('no reason recorded');
    expect(screen.getByTestId('unit-record-why').textContent).toContain('step: no stamp row · since not recorded');
    expect(screen.getByTestId('unit-record-verdicts').textContent).toBe('review: no review yetreport: no VERDICT line in report.md');
    expect(screen.getByTestId('unit-record-job').textContent).toBe('job: none recorded in the unit folder');
    expect(screen.getByTestId('unit-record-faults').textContent).toBe('ledger could not be read');
  });

  it('names the broken lane and says how much of the stamps was read', () => {
    for (const [stamps, stampLanes, words] of [
      ['partial (gamma: not JSON)', ['gamma'], 'stamps could only be read in part (gamma)'],
      ['partial (The work list of extra was not found.)', ['extra'], 'stamps could only be read in part (extra)'],
      ['unreadable (alpha: not JSON; beta: not JSON)', ['alpha', 'beta'], 'stamps could not be read (alpha, beta)'],
      ['unreadable (ENOTDIR)', undefined, 'stamps could not be read'],
      ['not found', undefined, 'stamps were not found'],
    ]) {
      render(<UnitRecordView record={{ ...RECORD, stampLanes, sources: { ...RECORD.sources, stamps } }} offsetMin={SGT} />);
      expect(screen.getByTestId('unit-record-faults').textContent).toBe(words);
      cleanup();
    }
  });

  it('opens a record file in place, says when it is truncated, and says why a file is refused', async () => {
    const fetch = vi.fn((url) => {
      if (url.includes('name=report.md')) return json({ name: 'report.md', size: 300 * 1024, text: 'x'.repeat(256 * 1024), truncated: true });
      if (url.includes('name=brief.md')) return json({ error: 'This is not a text file.' }, 415);
      return json({ name: 'review-r1.md', size: 4000, text: 'body\nVERDICT: FINDINGS HIGH=2', truncated: false });
    });
    vi.stubGlobal('fetch', fetch);
    render(<UnitRecordView record={RECORD} offsetMin={SGT} />);
    fireEvent.click(screen.getByText('review-r1.md'));
    expect((await screen.findByTestId('unit-file-viewer')).textContent).toContain('VERDICT: FINDINGS HIGH=2');
    // COMP-USABILITY-S8-BRIEF-OPENS-WHERE-YOU-LOOK: the viewer opens at the top of the record, before its fields.
    expect(screen.getByTestId('unit-record').firstElementChild.contains(screen.getByTestId('unit-file-viewer'))).toBe(true);
    expect(fetch).toHaveBeenCalledWith('/api/units/LEMON-CELLAR-FLOWER-LADDER-1/file?name=review-r1.md', expect.anything());
    fireEvent.click(screen.getByText('report.md'));
    expect((await screen.findByTestId('unit-file-truncated')).textContent).toBe('truncated: first 256 KB of 300 KB');
    fireEvent.click(screen.getByText('brief.md'));
    expect((await screen.findByTestId('unit-file-error')).textContent).toBe('brief.md not shown. This is not a text file.');
    fireEvent.click(screen.getByLabelText('Close brief.md'));
    expect(screen.queryByTestId('unit-file-viewer')).toBeNull();
    expect(screen.getByTestId('unit-record').firstElementChild).toBe(screen.getByTestId('unit-record-why'));
  });
});

describe('UnitRecord (the read)', () => {
  it('reads /api/units/<id>/record once and draws it', async () => {
    const fetch = vi.fn(() => json(RECORD));
    vi.stubGlobal('fetch', fetch);
    render(<UnitRecord id="LEMON-CELLAR-FLOWER-LADDER-1" offsetMin={SGT} />);
    expect(screen.getByTestId('unit-record-loading')).toBeTruthy();
    expect((await screen.findByTestId('unit-record-why')).textContent).toContain('land refused on core');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][0]).toBe('/api/units/LEMON-CELLAR-FLOWER-LADDER-1/record');
  });

  it('a refused read says why, keeps the fallback, and Retry reads again', async () => {
    const fetch = vi.fn(() => json({ error: 'This unit is private or sealed, so its papers are not shown here.' }, 403));
    vi.stubGlobal('fetch', fetch);
    render(<UnitRecord id="GTM-X-1" fallback={<div data-testid="fb">index facts</div>} />);
    expect((await screen.findByTestId('unit-record-error')).textContent).toContain('The record of GTM-X-1 could not be read. This unit is private or sealed, so its papers are not shown here.');
    expect(screen.getByTestId('fb')).toBeTruthy();
    fireEvent.click(screen.getByText('Retry'));
    await screen.findByTestId('unit-record-error');
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
