/**
 * overview-evidence.test.jsx — COMP-OVERVIEW-1 fix r2 (Astra Q1, Q4): a citation opens the line that states it now,
 * stays inside the window, can be pinned by touch and read by keyboard, and a drifted or unavailable cite says so in the
 * server's words. wsFetch is mocked: no network, no live store.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';

const routes = { byCite: {} };
vi.mock('../../src/lib/wsFetch.js', () => ({
  wsFetch: async (url) => {
    const c = decodeURIComponent(String(url).split('c=')[1] ?? '');
    const r = routes.byCite[c];
    if (!r) return { ok: false, status: 404, json: async () => ({ error: 'unavailable: no source states that A-1 depends on GONE-1 any more' }) };
    return { ok: true, status: 200, json: async () => r };
  },
  setWorkspaceId() {}, getWorkspaceId: () => null, setAuthMode() {}, getAuthMode: () => 'local',
}));

import SourceCite, { clampShift } from '../../src/components/first/shared/SourceCite.jsx';
import { Evidence } from '../../src/overview/Links.jsx';
import { resetSourceReads } from '../../src/components/first/shared/useSourceReads.js';

const DEP = 'feature:A-1#depends_on:B-1@roadmap';
beforeEach(() => {
  cleanup(); resetSourceReads();
  routes.byCite = { [DEP]: { cite: DEP, text: '**Depends On:** B-1 (shape note)', path: '/w/ROADMAP.md', line: 6669, provenance: 'roadmap depends_on', note: 'the record says line 6634; the text is now at line 6669' } };
});

describe('citation panel', () => {
  it('shifts left only as far as needed to stay inside the window, never past its left edge', () => {
    expect(clampShift({ left: 10, right: 300 }, 390)).toBe(0);
    expect(clampShift({ left: 200, right: 700 }, 390)).toBe(-192);
    expect(clampShift({ left: 20, right: 700 }, 390)).toBe(-12);
  });

  it('opens the line that states the dependency now, with its provenance and the drift note', async () => {
    render(<Evidence edges={[{ evidence: [{ label: 'roadmap depends_on', cite: DEP }] }]} />);
    fireEvent.focus(screen.getByTestId('source-cite'));
    expect(await screen.findByText('**Depends On:** B-1 (shape note)')).toBeTruthy();
    const pop = screen.getByTestId('source-cite-pop');
    expect(pop.textContent).toContain('/w/ROADMAP.md:6669');
    expect(pop.textContent).toContain('From roadmap depends_on.');
    expect(screen.getByTestId('source-cite-note').textContent).toMatch(/record says line 6634/);
    expect(pop.className).toMatch(/max-w-\[min\(32rem,calc\(100vw-1rem\)\)\]/);
    expect(pop.getAttribute('tabindex')).toBe('0');
  });

  it('a tap pins the panel open (hover leaving does not close it); a second tap or Escape closes it', async () => {
    render(<SourceCite text="dep" cites={[DEP]} />);
    const t = screen.getByTestId('source-cite');
    fireEvent.mouseEnter(t.parentElement);
    fireEvent.click(t);
    fireEvent.mouseLeave(t.parentElement);
    expect(await screen.findByTestId('source-cite-pop')).toBeTruthy();
    fireEvent.keyDown(t, { key: 'Escape' });
    expect(screen.queryByTestId('source-cite-pop')).toBeNull();
    fireEvent.click(t);
    expect(screen.getByTestId('source-cite-pop')).toBeTruthy();
    fireEvent.click(t);
    expect(screen.queryByTestId('source-cite-pop')).toBeNull();
  });

  it('an unavailable cite shows the server words, never a line', async () => {
    render(<SourceCite text="gone" cites={['feature:A-1#depends_on:GONE-1@roadmap']} />);
    fireEvent.click(screen.getByTestId('source-cite'));
    expect(await screen.findByText(/could not be read: unavailable: no source states that A-1 depends on GONE-1/)).toBeTruthy();
  });
});
