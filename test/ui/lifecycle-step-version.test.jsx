/** B-LC1 on screen: each step names its version, and an old "reviewed" is marked once the work has moved on. */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import ItemDetailPanel from '../../src/components/vision/ItemDetailPanel.jsx';
import { assembleTimeline } from '../../src/components/vision/timelineAssembler.js';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const P = '1'.repeat(64);
const Q = '2'.repeat(64);
const noop = () => {};
const props = {
  items: [], connections: [], gates: [], onUpdate: noop, onDelete: noop, onCreateConnection: noop,
  onDeleteConnection: noop, onSelect: noop, onClose: noop, onPressureTest: noop, onResolveGate: noop,
};
const step = (phase, outcome, version) => ({ phase, to: phase, outcome, timestamp: '2026-12-24T10:00:00Z', ...(version && { version }) });
const item = (...phaseHistory) => ({ id: 'i1', type: 'feature', title: 'F', status: 'in_progress', lifecycle: { currentPhase: 'plan', featureCode: 'F-1', phaseHistory } });
let current;
const rows = () => within(screen.getByTestId('lifecycle-history')).getAllByRole('listitem').map((li) => li.textContent);

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async (url) => String(url).endsWith('/api/vision/items/i1/lifecycle') && current
    ? new Response(JSON.stringify({ currentVersion: current }), { status: 200 })
    : new Response('{}', { status: 404 })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('the version in a feature history', () => {
  it('marks the older step, not the one about the present version, and says unknown for an old record', async () => {
    current = { commit: B, uncommitted: false, plan: Q };
    render(<ItemDetailPanel {...props} item={item(
      step('explore_design', 'approved'),
      step('blueprint', 'reviewed', { commit: A, uncommitted: false, plan: P }),
      step('plan', 'approved', { commit: B, uncommitted: false, plan: Q }),
    )} />);
    await waitFor(() => expect(screen.getByText(/About an older version/)).toBeTruthy());
    const [old, reviewed, now] = rows();
    expect(old).toContain('version unknown');
    expect(old).not.toContain('older version');
    expect(reviewed).toContain('(reviewed)');
    expect(reviewed).toContain('version aaaaaaa, plan 111111');
    expect(reviewed).toContain('About an older version: the project is on another commit now, the plan has changed.');
    expect(now).toContain('version bbbbbbb, plan 222222');
    expect(now).not.toContain('older version');
  });

  it('shows a single step too, and claims nothing when the present version cannot be read', async () => {
    current = null;
    render(<ItemDetailPanel {...props} item={item(step('plan', 'reviewed', { commit: A, uncommitted: true, plan: null }))} />);
    await waitFor(() => expect(screen.getByText('Could not check whether the work has changed since.')).toBeTruthy());
    expect(rows()[0]).toContain('version aaaaaaa with uncommitted changes');
    expect(screen.queryByText(/older version/)).toBeNull();
  });

  it('names the version in the event timeline', () => {
    const [event] = assembleTimeline(null, null, item(step('plan', 'reviewed', { commit: A, uncommitted: false, plan: null })));
    expect(event.detail).toBe('reviewed, version aaaaaaa');
  });
});
