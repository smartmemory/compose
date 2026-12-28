/**
 * COMP-PARITY-3: EnvironmentHealthPanel — header dot reflects summary; popover
 * renders dep/version/hook detail; ↻ refetches with ?refresh=1; the fetch
 * re-runs when the resolved workspace identity changes (in-app project switch).
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, act } from '@testing-library/react';

vi.mock('../../src/lib/wsFetch.js', () => ({ wsFetch: vi.fn(), pairLinkBackTo: () => '/m/pair' }));

// Mutable workspace the mocked hook returns; tests reassign to simulate switches.
let mockWs = { loading: false, workspace: { id: 'ws-1', root: '/repo/one' } };
vi.mock('../../src/contexts/WorkspaceContext.jsx', () => ({
  useWorkspace: () => mockWs,
}));

import { wsFetch } from '../../src/lib/wsFetch.js';
import EnvironmentHealthPanel from '../../src/components/cockpit/EnvironmentHealthPanel.jsx';

function healthResponse(overrides = {}) {
  return {
    summary: 'warn',
    dependencies: {
      present: [{ id: 'superpowers:tdd' }],
      missing: [{ id: 'refactor', optional: false, install: 'npm i -g refactor' }],
    },
    binaries: { present: [{ id: 'rtk' }], missing: [] },
    version: { current: '0.2.0', latest: '0.3.0', behind: true, source: 'cache' },
    hooks: {
      'post-commit': { state: 'absent' },
      'pre-push': { state: 'installed-stale', reason: 'STALE_WORKSPACE_ID', expected: { workspaceId: 'ws-1' } },
    },
    ...overrides,
  };
}

function mockHealth(body) {
  wsFetch.mockResolvedValue({ ok: true, json: async () => body });
}

describe('EnvironmentHealthPanel', () => {
  beforeEach(() => {
    wsFetch.mockReset();
    mockWs = { loading: false, workspace: { id: 'ws-1', root: '/repo/one' } };
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('fetches on mount and renders the dot (warn → amber)', async () => {
    mockHealth(healthResponse());
    render(<EnvironmentHealthPanel />);
    await waitFor(() => expect(wsFetch).toHaveBeenCalledWith('/api/environment-health'));
    const dot = screen.getByTestId('env-health-dot');
    expect(dot.getAttribute('title')).toMatch(/warn/);
  });

  it('opens the popover and renders dependency, version, and hook detail', async () => {
    mockHealth(healthResponse());
    render(<EnvironmentHealthPanel />);
    await waitFor(() => expect(wsFetch).toHaveBeenCalled());

    fireEvent.click(screen.getByTestId('env-health-dot'));
    expect(screen.getByTestId('env-health-panel')).toBeTruthy();
    // missing required dep row
    expect(screen.getByTestId('env-health-dependency-refactor')).toBeTruthy();
    // version drift
    expect(screen.getByTestId('env-health-version').textContent).toMatch(/0\.2\.0 → 0\.3\.0/);
    // per-hook rows
    expect(screen.getByTestId('env-health-hook-post-commit').textContent).toMatch(/absent/);
    expect(screen.getByTestId('env-health-hook-pre-push').textContent).toMatch(/installed-stale.*STALE_WORKSPACE_ID/);
  });

  it('↻ refresh refetches with ?refresh=1', async () => {
    mockHealth(healthResponse());
    render(<EnvironmentHealthPanel />);
    await waitFor(() => expect(wsFetch).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByTestId('env-health-dot'));
    fireEvent.click(screen.getByTestId('env-health-refresh'));
    await waitFor(() => expect(wsFetch).toHaveBeenCalledWith('/api/environment-health?refresh=1'));
  });

  it('renders an error state when the fetch rejects, without throwing', async () => {
    wsFetch.mockRejectedValue(new Error('boom'));
    render(<EnvironmentHealthPanel />);
    await waitFor(() => expect(wsFetch).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId('env-health-dot'));
    expect(screen.getByTestId('env-health-panel').textContent).toMatch(/The check of the environment(?!.*boom)/);
  });

  it('refetches when the resolved workspace root changes (in-app project switch)', async () => {
    mockHealth(healthResponse());
    const { rerender } = render(<EnvironmentHealthPanel />);
    await waitFor(() => expect(wsFetch).toHaveBeenCalledTimes(1));

    // Same id, different root — must still refetch (id-alone keying would miss this).
    mockWs = { loading: false, workspace: { id: 'ws-1', root: '/repo/two' } };
    rerender(<EnvironmentHealthPanel />);
    await waitFor(() => expect(wsFetch).toHaveBeenCalledTimes(2));
  });

  it('ignores a stale out-of-order response (newer workspace wins)', async () => {
    // The initial fetch resolves LATE; a workspace switch triggers a second
    // fetch that resolves FIRST with fresh data. The stale late response must
    // NOT overwrite the newer one (else the dot shows the wrong workspace).
    let resolveStale;
    const stalePromise = new Promise((res) => { resolveStale = res; });
    wsFetch
      .mockImplementationOnce(() => stalePromise) // initial mount fetch — resolves last
      .mockResolvedValueOnce({ ok: true, json: async () => healthResponse({ summary: 'error' }) }); // switch fetch — resolves first

    const { rerender } = render(<EnvironmentHealthPanel />);
    await waitFor(() => expect(wsFetch).toHaveBeenCalledTimes(1));

    // In-app project switch: same nothing, new root → effect refetches (call #2).
    mockWs = { loading: false, workspace: { id: 'ws-2', root: '/repo/two' } };
    rerender(<EnvironmentHealthPanel />);
    await waitFor(() => expect(screen.getByTestId('env-health-dot').getAttribute('title')).toMatch(/error/));

    // now let the stale initial fetch resolve — it must be ignored
    resolveStale({ ok: true, json: async () => healthResponse({ summary: 'ok' }) });
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByTestId('env-health-dot').getAttribute('title')).toMatch(/error/);
  });

  it('shows a Repair hooks button (stale/absent present) that POSTs and refetches, no force', async () => {
    mockHealth(healthResponse()); // post-commit absent, pre-push stale → repairable, no foreign
    render(<EnvironmentHealthPanel />);
    await waitFor(() => expect(wsFetch).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByTestId('env-health-dot'));

    const btn = screen.getByTestId('env-health-repair-hooks');
    fireEvent.click(btn);

    // POSTs to the repair endpoint with force:false (no foreign hook present).
    await waitFor(() =>
      expect(wsFetch).toHaveBeenCalledWith(
        '/api/environment-health/repair-hooks',
        expect.objectContaining({ method: 'POST' }),
      ),
    );
    const postCall = wsFetch.mock.calls.find((c) => c[0] === '/api/environment-health/repair-hooks');
    expect(JSON.parse(postCall[1].body)).toEqual({ force: false });
    // Refetches the GET afterward (1 mount + 1 POST + 1 refetch).
    await waitFor(() =>
      expect(wsFetch.mock.calls.filter((c) => c[0] === '/api/environment-health').length).toBe(2),
    );
  });

  it('foreign hook → Repair gated behind window.confirm; confirming POSTs force:true', async () => {
    mockHealth(healthResponse({
      hooks: { 'post-commit': { state: 'installed-current', workspace: 'ws-1' }, 'pre-push': { state: 'foreign' } },
    }));
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<EnvironmentHealthPanel />);
    await waitFor(() => expect(wsFetch).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByTestId('env-health-dot'));

    fireEvent.click(screen.getByTestId('env-health-repair-hooks'));
    expect(confirmSpy).toHaveBeenCalled();
    await waitFor(() => {
      const postCall = wsFetch.mock.calls.find((c) => c[0] === '/api/environment-health/repair-hooks');
      expect(postCall).toBeTruthy();
      expect(JSON.parse(postCall[1].body)).toEqual({ force: true });
    });
  });

  it('foreign hook → declining the confirm does NOT POST', async () => {
    mockHealth(healthResponse({
      hooks: { 'post-commit': { state: 'installed-current', workspace: 'ws-1' }, 'pre-push': { state: 'foreign' } },
    }));
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<EnvironmentHealthPanel />);
    await waitFor(() => expect(wsFetch).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByTestId('env-health-dot'));

    fireEvent.click(screen.getByTestId('env-health-repair-hooks'));
    // No repair POST should have been issued.
    expect(wsFetch.mock.calls.some((c) => c[0] === '/api/environment-health/repair-hooks')).toBe(false);
  });

  it('surfaces a guarded repair auth failure (HTTP 401) as an error, not a silent success', async () => {
    // GET → repairable health (post-commit absent, pre-push stale; no foreign → no confirm).
    // POST repair → 401 with an {error} body and NO `ok` field (wsFetch does not throw).
    wsFetch.mockImplementation((url) => {
      if (url === '/api/environment-health/repair-hooks') {
        return Promise.resolve({ ok: false, status: 401, json: async () => ({ error: 'Unauthorized' }) });
      }
      return Promise.resolve({ ok: true, json: async () => healthResponse() });
    });
    render(<EnvironmentHealthPanel />);
    await waitFor(() => expect(wsFetch).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId('env-health-dot'));
    fireEvent.click(screen.getByTestId('env-health-repair-hooks'));
    await waitFor(() => expect(screen.getByTestId('env-health-panel').textContent).toMatch(/not signed in/));
    expect(screen.getByTestId('env-health-panel').textContent).not.toMatch(/Unauthorized/);
    expect(screen.getByRole('link', { name: /Pair this browser/ }).getAttribute('href')).toBe('/m/pair');
  });

  it('a failed repair shows the reason in words, the raw text goes to the console (A09-H4)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    wsFetch.mockImplementation((url) => Promise.resolve(url.endsWith('repair-hooks')
      ? { ok: true, status: 200, json: async () => ({ ok: false, error: 'exited with status 1', reason: 'Compose may not write there.', stderr: 'EACCES raw' }) }
      : { ok: true, json: async () => healthResponse() }));
    render(<EnvironmentHealthPanel />);
    await waitFor(() => expect(wsFetch).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId('env-health-dot'));
    fireEvent.click(await screen.findByTestId('env-health-repair-hooks'));
    await waitFor(() => expect(screen.getByTestId('env-health-panel').textContent).toMatch(/Compose may not write there/));
    expect(screen.getByTestId('env-health-panel').textContent).not.toMatch(/status 1|EACCES/);
    expect(JSON.stringify(warn.mock.calls)).toMatch(/EACCES raw/);
  });

  it('a hook that cannot be read is named and can be replaced, after a question (A09-H3)', async () => {
    mockHealth(healthResponse({ hooks: { 'post-commit': { state: 'installed-current' }, 'pre-push': { state: 'unreadable' } } }));
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<EnvironmentHealthPanel />);
    await waitFor(() => expect(wsFetch).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId('env-health-dot'));
    expect(screen.getByTestId('env-health-hook-pre-push').textContent).toMatch(/cannot be read/);
    fireEvent.click(screen.getByTestId('env-health-repair-hooks'));
    expect(ask.mock.calls[0][0]).toMatch(/cannot be read/);
    await waitFor(() => expect(JSON.parse(wsFetch.mock.calls.find((c) => c[0].endsWith('repair-hooks'))[1].body)).toEqual({ force: true }));
  });

  it('reads itself again after a failure and after a good read (A09-H5)', async () => {
    vi.useFakeTimers();
    try {
      wsFetch.mockRejectedValue(new Error('gone'));
      render(<EnvironmentHealthPanel />);
      await act(async () => {});
      expect(screen.getByTestId('env-health-dot').title).toMatch(/unavailable/);
      mockHealth(healthResponse({ summary: 'ok' }));
      await act(async () => { await vi.advanceTimersByTimeAsync(11000); });
      expect(screen.getByTestId('env-health-dot').title).toMatch(/ok/);
      mockHealth(healthResponse({ summary: 'error' }));
      await act(async () => { await vi.advanceTimersByTimeAsync(61000); });
      expect(screen.getByTestId('env-health-dot').title).toMatch(/error/);
      const n = wsFetch.mock.calls.length;
      cleanup();
      await vi.advanceTimersByTimeAsync(200000);
      expect(wsFetch.mock.calls.length).toBe(n);
    } finally { vi.useRealTimers(); }
  });

  it('no Repair button when every managed hook is installed-current', async () => {
    mockHealth(healthResponse({
      summary: 'ok',
      hooks: {
        'post-commit': { state: 'installed-current', workspace: 'ws-1' },
        'pre-push': { state: 'installed-current', workspace: 'ws-1' },
      },
    }));
    render(<EnvironmentHealthPanel />);
    await waitFor(() => expect(wsFetch).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId('env-health-dot'));
    expect(screen.queryByTestId('env-health-repair-hooks')).toBeNull();
  });

  it('renders copy buttons for a missing dep install command and for compose update', async () => {
    mockHealth(healthResponse());
    render(<EnvironmentHealthPanel />);
    await waitFor(() => expect(wsFetch).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId('env-health-dot'));

    expect(screen.getByTestId('env-health-copy-refactor')).toBeTruthy();
    expect(screen.getByTestId('env-health-copy-version')).toBeTruthy();
  });

  it('copy button writes the command text to the clipboard', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    mockHealth(healthResponse());
    render(<EnvironmentHealthPanel />);
    await waitFor(() => expect(wsFetch).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId('env-health-dot'));

    fireEvent.click(screen.getByTestId('env-health-copy-version'));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('compose update'));
  });

  it('names the installed version when nobody can be asked for a newer one', async () => {
    mockHealth(healthResponse({ version: null, installed: '0.8.0' }));
    render(<EnvironmentHealthPanel />);
    await waitFor(() => expect(wsFetch).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId('env-health-dot'));
    expect(screen.getByTestId('env-health-version').textContent).toContain('0.8.0 (version check unavailable)');
  });

  it('a version that was not read shows "unavailable" and the dot does not say ok', async () => {
    mockHealth(healthResponse({ summary: 'warn', version: null, dependencies: { present: [], missing: [] }, binaries: { present: [], missing: [] }, hooks: { 'post-commit': { state: 'absent' }, 'pre-push': { state: 'installed-current', workspace: 'ws-1' } } }));
    render(<EnvironmentHealthPanel />);
    await waitFor(() => expect(wsFetch).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId('env-health-dot'));
    expect(screen.getByTestId('env-health-version').textContent).toMatch(/unavailable/);
    expect(screen.getByTestId('env-health-dot').getAttribute('title')).toMatch(/warn/);
  });
});
