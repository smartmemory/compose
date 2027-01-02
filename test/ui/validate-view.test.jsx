/**
 * COMP-PARITY-6: ValidateView — fetches GET /api/validate on mount (project
 * scope by default), groups findings by severity, supports a Project↔Feature
 * scope toggle, a ↻ refresh, an empty state, and degrades on an
 * { unavailable } body — never throws.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';

vi.mock('../../src/lib/wsFetch.js', () => ({ wsFetch: vi.fn(), getWorkspaceId: () => null }));
// The panels above the findings ask their own routes. They have their own tests: review-evidence.test.jsx, release-record.test.jsx.
vi.mock('../../src/components/vision/ReviewEvidence.jsx', () => ({ default: () => null }));
vi.mock('../../src/components/build/ReleaseRecord.jsx', () => ({ default: () => null }));

import { wsFetch } from '../../src/lib/wsFetch.js';
import ValidateView from '../../src/components/vision/ValidateView.jsx';

function validateResponse(overrides = {}) {
  const findings = overrides.findings ?? [
    { severity: 'error', kind: 'ROUNDTRIP_NOT_FIXED_POINT', detail: 'roadmap diverges on regen' },
    { severity: 'warning', kind: 'ROADMAP_LOSSY', detail: 'lossy phase order', feature_code: 'FOO-1' },
    { severity: 'info', kind: 'ROADMAP_NARRATIVE_OWNED', detail: 'narrative-owned' },
  ];
  const bySeverity = overrides.bySeverity ?? { error: 1, warning: 1, info: 1 };
  return { scope: 'project', validated_at: 'X', findings, bySeverity, ...overrides };
}

function mockValidate(body) {
  wsFetch.mockResolvedValue({ ok: true, json: async () => body });
}

describe('ValidateView', () => {
  beforeEach(() => {
    wsFetch.mockReset();
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('names the version that was checked, or says it is unknown', async () => {
    mockValidate(validateResponse({ version: { commit: 'a'.repeat(40), uncommitted: true } }));
    const { unmount } = render(<ValidateView />);
    expect(await screen.findByText(/Checked on version aaaaaaa with uncommitted changes/)).toBeTruthy();
    unmount();
    mockValidate(validateResponse({ composeVersion: '9.8.7', version: { commit: 'b'.repeat(40), uncommitted: false } }));
    const named = render(<ValidateView />);
    expect(await screen.findByText(/Checked by Compose 9\.8\.7 on version bbbbbbb/)).toBeTruthy();
    named.unmount();
    mockValidate(validateResponse());
    render(<ValidateView />);
    expect(await screen.findByText(/Checked on version unknown/)).toBeTruthy();
  });

  it('fetches on mount with project scope and renders grouped findings', async () => {
    mockValidate(validateResponse());
    render(<ValidateView />);
    await waitFor(() => expect(wsFetch).toHaveBeenCalledWith('/api/validate?scope=project'));

    // Each severity group renders with its row(s).
    expect(screen.getByTestId('validate-group-error')).toBeTruthy();
    expect(screen.getByTestId('validate-group-warning')).toBeTruthy();
    expect(screen.getByTestId('validate-group-info')).toBeTruthy();
    expect(screen.getByTestId('validate-finding-error').textContent).toMatch(/ROUNDTRIP_NOT_FIXED_POINT/);
    expect(screen.getByTestId('validate-finding-error').textContent).toMatch(/roadmap diverges on regen/);
    expect(screen.getByTestId('validate-finding-warning').textContent).toMatch(/FOO-1/);
  });

  it('renders the bySeverity counts in the toolbar', async () => {
    mockValidate(validateResponse({ bySeverity: { error: 2, warning: 3, info: 4 } }));
    render(<ValidateView />);
    await waitFor(() => expect(wsFetch).toHaveBeenCalled());
    const toolbar = screen.getByTestId('validate-toolbar');
    expect(toolbar.textContent).toMatch(/2 error/);
    expect(toolbar.textContent).toMatch(/3 warning/);
    expect(toolbar.textContent).toMatch(/4 info/);
  });

  it('renders the empty state when there are no findings (no error)', async () => {
    mockValidate(validateResponse({ findings: [], bySeverity: { error: 0, warning: 0, info: 0 } }));
    render(<ValidateView />);
    await waitFor(() => expect(wsFetch).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByText('No findings')).toBeTruthy());
    expect(screen.queryByTestId('validate-group-error')).toBeNull();
  });

  it('scope toggle to feature refetches with ?scope=feature&featureCode=…', async () => {
    mockValidate(validateResponse());
    render(<ValidateView featureCode="FOO-1" />);
    await waitFor(() => expect(wsFetch).toHaveBeenCalledWith('/api/validate?scope=project'));

    fireEvent.change(screen.getByTestId('validate-scope'), { target: { value: 'feature' } });
    await waitFor(() =>
      expect(wsFetch).toHaveBeenCalledWith('/api/validate?scope=feature&featureCode=FOO-1'),
    );
  });

  it('refresh button re-invokes wsFetch', async () => {
    mockValidate(validateResponse());
    render(<ValidateView />);
    await waitFor(() => expect(wsFetch).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByTestId('validate-refresh'));
    await waitFor(() => expect(wsFetch).toHaveBeenCalledTimes(2));
  });

  it('degrades on an { unavailable } body — shows the unavailable message, no throw', async () => {
    mockValidate({ scope: 'project', findings: [], bySeverity: { error: 0, warning: 0, info: 0 }, unavailable: true, error: 'validate failed' });
    render(<ValidateView />);
    await waitFor(() => expect(wsFetch).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByText(/Validation unavailable/)).toBeTruthy());
    expect(screen.getByText('Validation unavailable.')).toBeTruthy();
  });

  it('renders an error state when the fetch rejects, without throwing', async () => {
    wsFetch.mockRejectedValue(new Error('boom'));
    render(<ValidateView />);
    await waitFor(() => expect(wsFetch).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByText('The check could not be read.')).toBeTruthy());
  });

  it('RULE-FRESH rows: loading shows a skeleton and never "found no issues"; a finished empty run does', async () => {
    const rows = [
      ['while the request is pending', () => wsFetch.mockImplementation(() => new Promise(() => {})), true],
      ['after a finished run with zero findings', () => mockValidate(validateResponse({ findings: [], bySeverity: {} })), false],
    ];
    for (const [name, arrange, loadingShown] of rows) {
      wsFetch.mockReset();
      arrange();
      render(<ValidateView />);
      if (loadingShown) {
        await waitFor(() => expect(screen.getByTestId('validate-loading'), name).toBeTruthy());
        expect(screen.queryByText(/found no issues/), name).toBeNull();
        expect(screen.getByText('Validating…'), name).toBeTruthy();
      } else {
        await waitFor(() => expect(screen.getByText(/found no issues/), name).toBeTruthy());
        expect(screen.queryByTestId('validate-loading'), name).toBeNull();
      }
      cleanup();
    }
  });
});

describe('validation on large workspaces', () => {
  afterEach(cleanup);
  it('searches every finding, including pages outside the initial view', async () => {
    mockValidate(validateResponse({ findings: Array.from({length: 120}, (_,i) =>
      ({ severity: 'warning', kind: 'CHECK', detail: 'row ' + i })), bySeverity: {warning:120} }));
    render(<ValidateView/>);
    fireEvent.click(await screen.findByRole('button',{name:/Show more warning/}));
    expect(screen.getAllByTestId('validate-finding-warning')).toHaveLength(100);
    fireEvent.change(screen.getByRole('searchbox'), {target: {value:'row 119'}});
    expect(screen.getAllByTestId('validate-finding-warning')).toHaveLength(1);
    expect(screen.getByText('row 119')).toBeTruthy();
  });
  it('does not turn a failed read into a clean result', async () => {
    wsFetch.mockResolvedValueOnce({ ok:false, json: async () => ({error:'Invalid scope'}) });
    render(<ValidateView/>);
    expect(await screen.findByText('The check could not be read.')).toBeTruthy();
    expect(screen.queryByText('No findings')).toBeNull();
  });
});

describe('validation response identity', () => {
  afterEach(cleanup);
  it('labels findings from a legacy project response without assuming a clean scope', async () => {
    mockValidate({ findings: [{ severity: 'error', kind: 'legacy', detail: 'Check this record' }] });
    render(<ValidateView />);
    expect(await screen.findByText(/Scope unconfirmed/)).toBeTruthy();
    expect(screen.getByText('Check this record')).toBeTruthy();
  });

  it.each([
    { findings: [] },
    { scope: 'feature', feature_code: 'FOO-1', findings: [] },
    { feature_code: 'FOO-1', findings: [{ severity: 'error', detail: 'Different feature' }] },
  ])('rejects a response that cannot establish project coverage %j', async body => {
    mockValidate(body);
    render(<ValidateView />);
    expect(await screen.findByText(/did not match this validation scope/)).toBeTruthy();
    expect(screen.queryByText(/found no issues|Different feature/)).toBeNull();
  });
});
