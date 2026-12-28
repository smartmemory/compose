/**
 * overview-evidence.test.jsx — COMP-OVERVIEW-1 fix r2 (Astra Q1, Q4): a citation opens the line that states it now,
 * stays inside the window, can be pinned by touch and read by keyboard, and a drifted or unavailable cite says so in the
 * server's words. wsFetch is mocked: no network, no live store.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';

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

  it('A02-F5: passing over a sentence opens nothing, so the panel never covers the rows below by itself', () => {
    render(<SourceCite text="dep" cites={[DEP]} />);
    const t = screen.getByTestId('source-cite');
    fireEvent.mouseEnter(t.parentElement);
    fireEvent.mouseOver(t);
    expect(screen.queryByTestId('source-cite-pop')).toBeNull();
  });

  it('A02-F5: a click elsewhere closes a panel that a click opened', async () => {
    render(<><SourceCite text="dep" cites={[DEP]} /><button type="button">Next row</button></>);
    const t = screen.getByTestId('source-cite');
    act(() => t.focus());
    fireEvent.click(t);
    expect(await screen.findByText('**Depends On:** B-1 (shape note)')).toBeTruthy();
    act(() => screen.getByText('Next row').focus());
    expect(screen.queryByTestId('source-cite-pop')).toBeNull();
  });

  it('a tap keeps the panel open when the pointer leaves; a second tap or Escape closes it', async () => {
    render(<SourceCite text="dep" cites={[DEP]} />);
    const t = screen.getByTestId('source-cite');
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

  it('an unavailable cite says so in words, never a line', async () => {
    render(<SourceCite text="gone" cites={['feature:A-1#depends_on:GONE-1@roadmap']} />);
    fireEvent.click(screen.getByTestId('source-cite'));
    expect(await screen.findByText(/^Source .+ could not be read\.$/)).toBeTruthy();
  });
  it('real-use regression: the settle re-measure keeps the shift (the panel stays inside), and a clipping container narrows the bound', async () => {
    vi.useFakeTimers();
    try {
      const real = HTMLElement.prototype.getBoundingClientRect;
      // the panel's unshifted box runs to 1486 in a 1440 window; its shift is read back from the inline transform
      HTMLElement.prototype.getBoundingClientRect = function () {
        if (this.getAttribute('data-testid') === 'source-cite-pop') {
          const m = /translateX\((-?\d+)px\)/.exec(this.style.transform || ''); const dx = m ? Number(m[1]) : 0;
          return { left: 974 + dx, right: 1486 + dx, top: 0, bottom: 90, width: 512, height: 90, x: 974 + dx, y: 0 };
        }
        if (this.getAttribute('data-testid') === 'clip') return { left: 800, right: 1400, top: 0, bottom: 900, width: 600, height: 900, x: 800, y: 0 };
        return real.call(this);
      };
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
      render(<div data-testid="clip" style={{ overflowX: 'auto' }}><SourceCite text="roadmap depends_on" cites={[DEP]} /></div>);
      fireEvent.click(screen.getByTestId('source-cite'));
      await act(async () => { await vi.advanceTimersByTimeAsync(300); });
      const pop = screen.getByTestId('source-cite-pop');
      // bound = the clipping container's right edge 1400 - 8: shift -94, kept after the 250 ms re-measure
      expect(pop.style.transform).toBe('translateX(-94px)');
      await act(async () => { await vi.advanceTimersByTimeAsync(300); window.dispatchEvent(new Event('resize')); });
      expect(screen.getByTestId('source-cite-pop').style.transform).toBe('translateX(-94px)');
      expect(screen.getByTestId('source-cite-pop').style.maxWidth).toBe(''); // 512 fits the 584 px span: not narrowed
      HTMLElement.prototype.getBoundingClientRect = real;
    } finally { vi.useRealTimers(); }
  });

  it('real-use regression: Escape closes the open panel only, not the drawer around it', async () => {
    const onDialogKey = vi.fn();
    render(<div onKeyDown={(e) => onDialogKey(e.defaultPrevented)}><SourceCite text="roadmap depends_on" cites={[DEP]} /></div>);
    const cite = screen.getByTestId('source-cite');
    fireEvent.click(cite);
    expect(screen.getByTestId('source-cite-pop')).toBeTruthy();
    fireEvent.keyDown(cite, { key: 'Escape' });
    expect(screen.queryByTestId('source-cite-pop')).toBeNull();
    expect(onDialogKey).not.toHaveBeenCalled(); // stopped: the drawer's own Escape never sees it
    fireEvent.keyDown(cite, { key: 'Escape' }); // closed panel: Escape goes on to the drawer
    expect(onDialogKey).toHaveBeenCalledWith(false);
  });
  it('real-use regression: a drawer narrower than the panel narrows the panel to its span, then keeps it inside', async () => {
    vi.useFakeTimers();
    const real = HTMLElement.prototype.getBoundingClientRect;
    try {
      // the drawer clips at 940..1440; an unnarrowed panel is 512 wide from 974; narrowed, it is maxWidth wide
      HTMLElement.prototype.getBoundingClientRect = function () {
        if (this.getAttribute('data-testid') === 'source-cite-pop') {
          const m = /translateX\((-?\d+)px\)/.exec(this.style.transform || ''); const dx = m ? Number(m[1]) : 0;
          const w = this.style.maxWidth ? parseInt(this.style.maxWidth, 10) : 512;
          return { left: 974 + dx, right: 974 + w + dx, top: 0, bottom: 90, width: w, height: 90, x: 974 + dx, y: 0 };
        }
        if (this.getAttribute('data-testid') === 'drawer') return { left: 940, right: 1440, top: 0, bottom: 900, width: 500, height: 900, x: 940, y: 0 };
        return real.call(this);
      };
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
      render(<div data-testid="drawer" style={{ overflowY: 'auto', overflowX: 'hidden' }}><SourceCite text="roadmap depends_on" cites={[DEP]} /></div>);
      fireEvent.click(screen.getByTestId('source-cite'));
      await act(async () => { await vi.advanceTimersByTimeAsync(300); });
      const pop = screen.getByTestId('source-cite-pop');
      expect(pop.style.maxWidth).toBe('484px'); // 500 - 2 * 8
      // 974 + 484 = 1458 > 1432: shifted back by 26, so it spans 948..1432, inside the drawer
      expect(pop.style.transform).toBe('translateX(-26px)');
    } finally { HTMLElement.prototype.getBoundingClientRect = real; vi.useRealTimers(); }
  });
  it('real-use regression: Escape inside the panel closes it and hands focus back to the citation without reopening it', async () => {
    render(<SourceCite text="roadmap depends_on" cites={[DEP]} />);
    const cite = screen.getByTestId('source-cite');
    cite.focus();
    fireEvent.keyDown(cite, { key: 'Enter' });
    const pop = await screen.findByTestId('source-cite-pop');
    pop.focus();
    fireEvent.keyDown(pop, { key: 'Escape' });
    expect(document.activeElement).toBe(cite);
    expect(screen.queryByTestId('source-cite-pop')).toBeNull();
  });
});
