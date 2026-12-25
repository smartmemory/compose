/**
 * COMP-USABILITY-S8-BRIEF-OPENS-WHERE-YOU-LOOK: a chosen record file opens at the top of the record and the panel's scroll
 * area moves to it; another file replaces it; closing puts the scroll area and focus back; a brief or report the folder
 * lacks says "no <name> yet"; the viewer's refusals (sealed, binary, size cap) are unchanged. The host is a plain div that
 * scrolls (jsdom draws no Tailwind), standing in for Day's block panel, the Map's side panel and Launch's record box.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { REPORT_FILE, UnitRecordView } from '../../src/components/cockpit/ops/looks/UnitRecord.jsx';
import UnitRecordPanel from '../../src/components/shared/UnitRecordPanel.jsx';

// 1. Fixtures -------------------------------------------------------------------------------------------------------------

const none = { count: 0, line: null, file: null, withoutVerdict: [] };
const RECORD = {
  id: 'CLINICAL-TRIALS-PACK-1', lane: 'lead-features', step: 'review', stampRow: true,
  why: { text: 'report says READY FOR REVIEW', since: Date.parse('2026-12-03T02:00:00Z'), source: 'report' },
  waitsOn: [], job: null, jobCount: 0, wave: null, events: [],
  verdicts: { review: none, report: { count: 1, line: 'VERDICT: READY FOR REVIEW', file: 'report.md', withoutVerdict: [] }, verdict: none },
  files: [{ name: 'brief.md', kind: 'brief', size: 9000 }, { name: 'report.md', kind: 'report', size: 4096 }],
  sources: { stamps: 'ok', 'unit folder': 'ok' },
};
const json = (body, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }));
const fileFetch = (over = {}) => vi.fn((url) => {
  const name = new URL(url, 'http://x').searchParams.get('name');
  if (over[name]) return over[name]();
  return json({ name, size: 2048, text: `# ${name}\nbody of ${name}`, truncated: false });
});

// Layout stand-in: the scroll area's top is at 100 on screen; the viewer sits at the top of the record, which starts 160 px
// into the scroll area's content, so on screen it is at 100 + 160 - scrollTop.
const AREA_TOP = 100;
const RECORD_OFFSET = 160;
let area = null;
beforeEach(() => {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function rect() {
    let top = 0;
    if (this === area) top = AREA_TOP;
    else if (this.firstChild?.dataset?.testid === 'unit-file-viewer') top = AREA_TOP + RECORD_OFFSET - (area?.scrollTop ?? 0);
    return { top, left: 0, right: 0, bottom: top, width: 0, height: 0, x: 0, y: top, toJSON() {} };
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); area = null; });

function renderInArea(ui, scrollTop = 300) {
  const out = render(<div data-testid="area" style={{ overflowY: 'auto', height: '400px' }}>{ui}</div>);
  area = screen.getByTestId('area');
  area.scrollTop = scrollTop;
  return out;
}

const firstInRecord = () => screen.getByTestId('unit-record').firstElementChild;

// 2. Viewer at the top ----------------------------------------------------------------------------------------------------

describe('a record file opens where the person is looking', () => {
  it('opens first in the record (before why, waits on, job, verdicts) and the scroll area moves to its top', async () => {
    vi.stubGlobal('fetch', fileFetch());
    renderInArea(<UnitRecordView record={RECORD} />);
    fireEvent.click(screen.getByRole('button', { name: 'brief.md' }));
    const viewer = await screen.findByTestId('unit-file-viewer');
    expect(firstInRecord().contains(viewer)).toBe(true);
    expect(viewer.compareDocumentPosition(screen.getByTestId('unit-record-why')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(viewer.textContent).toContain('body of brief.md');
    expect(screen.getByLabelText('Close brief.md')).toBeTruthy();
    // 300 + (100 + 160 - 300) - 100 = 160: the viewer's top now sits at the scroll area's top.
    expect(area.scrollTop).toBe(RECORD_OFFSET);
  });

  it('another file replaces the shown one at the top', async () => {
    vi.stubGlobal('fetch', fileFetch());
    renderInArea(<UnitRecordView record={RECORD} />);
    fireEvent.click(screen.getByRole('button', { name: 'brief.md' }));
    await screen.findByText(/body of brief\.md/);
    fireEvent.click(screen.getByRole('button', { name: 'report.md' }));
    await screen.findByText(/body of report\.md/);
    expect(screen.getAllByTestId('unit-file-viewer')).toHaveLength(1);
    expect(screen.queryByText(/body of brief\.md/)).toBeNull();
    expect(firstInRecord().contains(screen.getByTestId('unit-file-viewer'))).toBe(true);
    expect(area.scrollTop).toBe(RECORD_OFFSET);
  });

  it('closing puts the scroll area back where it was and focus on the file link', async () => {
    vi.stubGlobal('fetch', fileFetch());
    renderInArea(<UnitRecordView record={RECORD} />, 300);
    fireEvent.click(screen.getByRole('button', { name: 'brief.md' }));
    await screen.findByText(/body of brief\.md/);
    fireEvent.click(screen.getByRole('button', { name: 'report.md' }));
    await screen.findByText(/body of report\.md/);
    fireEvent.click(screen.getByLabelText('Close report.md'));
    expect(screen.queryByTestId('unit-file-viewer')).toBeNull();
    expect(area.scrollTop).toBe(300);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'report.md' }));
    expect(firstInRecord()).toBe(screen.getByTestId('unit-record-why'));
  });

  it('clicking the open file link again closes it the same way', async () => {
    vi.stubGlobal('fetch', fileFetch());
    renderInArea(<UnitRecordView record={RECORD} />, 220);
    fireEvent.click(screen.getByRole('button', { name: 'brief.md' }));
    await screen.findByText(/body of brief\.md/);
    fireEvent.click(screen.getByRole('button', { name: 'brief.md' }));
    expect(screen.queryByTestId('unit-file-viewer')).toBeNull();
    expect(area.scrollTop).toBe(220);
  });

  it('a file opened with the panel (the Map verdict link) is at the top and moves nothing', async () => {
    vi.stubGlobal('fetch', fileFetch());
    renderInArea(<UnitRecordView record={RECORD} initialFile={REPORT_FILE} />, 0);
    await screen.findByText(/body of report\.md/);
    expect(firstInRecord().contains(screen.getByTestId('unit-file-viewer'))).toBe(true);
    expect(area.scrollTop).toBe(0);
  });

  it('the shared panel with its own header (Map, shell panel) shows the viewer first in its record', async () => {
    vi.stubGlobal('fetch', vi.fn((url) => (url.endsWith('/record') ? json(RECORD) : fileFetch()(url))));
    render(<UnitRecordPanel id="CLINICAL-TRIALS-PACK-1" onClose={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'brief.md' }));
    await screen.findByText(/body of brief\.md/);
    expect(firstInRecord().contains(screen.getByTestId('unit-file-viewer'))).toBe(true);
  });
});

// 3. Missing files and unchanged refusals ---------------------------------------------------------------------------------

describe('missing files and refusals', () => {
  it('a folder with a brief and no report says "no report.md yet" in place of a link', () => {
    render(<UnitRecordView record={{ ...RECORD, files: [{ name: 'brief.md', kind: 'brief', size: 10 }] }} />);
    expect(screen.getByTestId('unit-record-missing').textContent).toBe('no report.md yet');
    expect(screen.queryByRole('button', { name: 'report.md' })).toBeNull();
  });

  it('a report of another name counts as a report; a folder with no brief says so; an empty folder keeps its words', () => {
    const { unmount } = render(<UnitRecordView record={{ ...RECORD, files: [{ name: 'report-seed.md', kind: 'report', size: 10 }] }} />);
    expect(screen.getAllByTestId('unit-record-missing').map((e) => e.textContent)).toEqual(['no brief.md yet']);
    unmount();
    render(<UnitRecordView record={{ ...RECORD, files: [] }} />);
    expect(screen.getByText('no brief, report or review files').closest('div').textContent).toBe('record: no brief, report or review files');
    expect(screen.queryByTestId('unit-record-missing')).toBeNull();
  });

  it('sealed, binary and over-cap files are refused or capped with the same words, at the top', async () => {
    vi.stubGlobal('fetch', fileFetch({
      'brief.md': () => json({ error: 'This unit is private or sealed, so its papers are not shown here.' }, 403),
      'report.md': () => json({ error: 'report.md is binary, not shown' }, 415),
      'review-r1.md': () => json({ name: 'review-r1.md', size: 300 * 1024, text: 'x'.repeat(256 * 1024), truncated: true }),
    }));
    const files = [...RECORD.files, { name: 'review-r1.md', kind: 'review', size: 300 * 1024 }];
    renderInArea(<UnitRecordView record={{ ...RECORD, files }} />);
    fireEvent.click(screen.getByRole('button', { name: 'brief.md' }));
    expect((await screen.findByTestId('unit-file-error')).textContent).toBe('brief.md not shown. This unit is private or sealed, so its papers are not shown here.');
    expect(firstInRecord().contains(screen.getByTestId('unit-file-error'))).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'report.md' }));
    expect((await screen.findByText(/report\.md not shown/)).textContent).toBe('report.md not shown: report.md is binary, not shown');
    fireEvent.click(screen.getByRole('button', { name: 'review-r1.md' }));
    expect((await screen.findByTestId('unit-file-truncated')).textContent).toBe('truncated: first 256 KB of 300 KB');
  });
});
