/**
 * open-loops-panel.test.jsx — vitest+jsdom tests for OpenLoopsPanel.jsx.
 *
 * Covers:
 *   - Empty state renders "No open loops for this feature"
 *   - Loop list renders sorted oldest-first
 *   - Stale badge appears for loops past TTL
 *   - Resolve button present for open loops
 *   - Collapse toggle hides/shows panel
 *   - localStorage key: compose:<feature-code>:openLoopsCollapsed
 *   - Panel hidden when featureCode is null
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import OpenLoopsPanel from '../../src/components/vision/OpenLoopsPanel.jsx';
import { NavigationContext } from '../../src/lib/navigation.jsx';
import { DialogProvider } from '../../src/components/ui/DialogProvider.jsx';

// ── Helpers ───────────────────────────────────────────────────────────────

const NOW = Date.now();

function makeItem(featureCode, loops = []) {
  return {
    id: 'item-1',
    lifecycle: {
      featureCode,
      lifecycle_ext: { open_loops: loops },
    },
  };
}

function makeLoop(overrides = {}) {
  const createdDaysAgo = overrides.daysAgo ?? 1;
  return {
    id: overrides.id ?? `loop-${Math.random().toString(36).slice(2)}`,
    kind: overrides.kind ?? 'deferred',
    summary: overrides.summary ?? 'test loop summary',
    created_at: new Date(NOW - createdDaysAgo * 86400000).toISOString(),
    parent_feature: overrides.parent_feature ?? 'FC-TEST',
    resolution: overrides.resolution ?? null,
    ttl_days: overrides.ttl_days ?? 90,
  };
}

// localStorage mock
const localStorageMock = (() => {
  let store = {};
  return {
    getItem: vi.fn((key) => store[key] ?? null),
    setItem: vi.fn((key, val) => { store[key] = val; }),
    clear: () => { store = {}; },
  };
})();
Object.defineProperty(window, 'localStorage', { value: localStorageMock, writable: false });

// ── Tests ─────────────────────────────────────────────────────────────────

describe('<OpenLoopsPanel> — not rendered when featureCode is null', () => {
  it('renders nothing when featureCode is null', () => {
    const { container } = render(<OpenLoopsPanel featureCode={null} items={[]} />);
    expect(container.firstChild).toBeNull();
  });
});

describe('<OpenLoopsPanel> — empty state', () => {
  beforeEach(() => { localStorageMock.clear(); });

  it('renders empty state message when no open loops', () => {
    const item = makeItem('FC-TEST', []);
    render(<OpenLoopsPanel featureCode="FC-TEST" items={[item]} />);
    expect(screen.getByTestId('open-loops-empty')).toBeTruthy();
    expect(screen.getByText(/No open loops for this feature/)).toBeTruthy();
  });

  it('renders add button in empty state', () => {
    const item = makeItem('FC-TEST', []);
    render(<OpenLoopsPanel featureCode="FC-TEST" items={[item]} />);
    expect(screen.getByTestId('add-loop-btn')).toBeTruthy();
  });
});

describe('<OpenLoopsPanel> — loop list', () => {
  beforeEach(() => { localStorageMock.clear(); });

  it('renders open loops sorted oldest-first', () => {
    const older = makeLoop({ id: 'loop-old', summary: 'older loop', daysAgo: 5 });
    const newer = makeLoop({ id: 'loop-new', summary: 'newer loop', daysAgo: 1 });
    const item = makeItem('FC-TEST', [newer, older]); // reversed order in data
    render(<OpenLoopsPanel featureCode="FC-TEST" items={[item]} />);

    const rows = document.querySelectorAll('[data-testid^="loop-row-"]');
    expect(rows.length).toBe(2);
    // Oldest should appear first
    expect(rows[0].getAttribute('data-testid')).toBe('loop-row-loop-old');
    expect(rows[1].getAttribute('data-testid')).toBe('loop-row-loop-new');
  });

  it('renders resolve button for open loops', () => {
    const loop = makeLoop({ id: 'loop-1' });
    const item = makeItem('FC-TEST', [loop]);
    render(<OpenLoopsPanel featureCode="FC-TEST" items={[item]} />);
    expect(screen.getByTestId('resolve-btn-loop-1')).toBeTruthy();
  });

  it('does not render resolve button for resolved loops', () => {
    const loop = makeLoop({
      id: 'loop-res',
      resolution: { resolved_at: new Date().toISOString(), resolved_by: 'ruze', note: '' },
    });
    const item = makeItem('FC-TEST', [loop]);
    render(<OpenLoopsPanel featureCode="FC-TEST" items={[item]} />);
    expect(screen.queryByTestId('resolve-btn-loop-res')).toBeNull();
  });

  it('does not show resolved loops in default view', () => {
    const resolved = makeLoop({
      id: 'loop-res',
      resolution: { resolved_at: new Date().toISOString(), resolved_by: 'ruze', note: '' },
    });
    const open = makeLoop({ id: 'loop-open' });
    const item = makeItem('FC-TEST', [resolved, open]);
    render(<OpenLoopsPanel featureCode="FC-TEST" items={[item]} />);

    // Only one row (the open one)
    const rows = document.querySelectorAll('[data-testid^="loop-row-"]');
    expect(rows.length).toBe(1);
    expect(rows[0].getAttribute('data-testid')).toBe('loop-row-loop-open');
  });
});

describe('<OpenLoopsPanel> — stale badge', () => {
  beforeEach(() => { localStorageMock.clear(); });

  it('shows >TTL badge for stale loops', () => {
    const staleLoop = makeLoop({ id: 'loop-stale', daysAgo: 100, ttl_days: 10 });
    const item = makeItem('FC-TEST', [staleLoop]);
    render(<OpenLoopsPanel featureCode="FC-TEST" items={[item]} />);
    expect(screen.getByTestId('stale-badge-loop-stale')).toBeTruthy();
  });

  it('does not show >TTL badge for fresh loops', () => {
    const freshLoop = makeLoop({ id: 'loop-fresh', daysAgo: 1, ttl_days: 90 });
    const item = makeItem('FC-TEST', [freshLoop]);
    render(<OpenLoopsPanel featureCode="FC-TEST" items={[item]} />);
    expect(screen.queryByTestId('stale-badge-loop-fresh')).toBeNull();
  });
});

describe('<OpenLoopsPanel> — collapse toggle', () => {
  beforeEach(() => { localStorageMock.clear(); localStorageMock.setItem.mockClear(); });

  it('panel is expanded by default', () => {
    const item = makeItem('FC-TEST', []);
    render(<OpenLoopsPanel featureCode="FC-TEST" items={[item]} />);
    expect(screen.getByTestId('open-loops-panel')).toBeTruthy();
    expect(screen.queryByTestId('open-loops-panel-collapsed')).toBeNull();
  });

  it('collapses when collapse button clicked', () => {
    const item = makeItem('FC-TEST', []);
    render(<OpenLoopsPanel featureCode="FC-TEST" items={[item]} />);
    fireEvent.click(screen.getByTestId('open-loops-collapse-btn'));
    expect(screen.getByTestId('open-loops-panel-collapsed')).toBeTruthy();
    expect(screen.queryByTestId('open-loops-panel')).toBeNull();
  });

  it('expands when expand button clicked from collapsed state', () => {
    // Start collapsed by pre-seeding localStorage
    localStorageMock.setItem('compose:FC-TEST:openLoopsCollapsed', 'true');
    const item = makeItem('FC-TEST', []);
    render(<OpenLoopsPanel featureCode="FC-TEST" items={[item]} />);
    expect(screen.getByTestId('open-loops-panel-collapsed')).toBeTruthy();
    fireEvent.click(screen.getByTestId('open-loops-expand-btn'));
    expect(screen.getByTestId('open-loops-panel')).toBeTruthy();
  });

  it('persists collapse state to localStorage with correct key', () => {
    const item = makeItem('FC-MYFEATURE', []);
    render(<OpenLoopsPanel featureCode="FC-MYFEATURE" items={[item]} />);
    fireEvent.click(screen.getByTestId('open-loops-collapse-btn'));
    expect(localStorageMock.setItem).toHaveBeenCalledWith(
      'compose:FC-MYFEATURE:openLoopsCollapsed',
      'true',
    );
  });
});

describe('<OpenLoopsPanel> — add modal', () => {
  beforeEach(() => { localStorageMock.clear(); });

  it('shows add modal when + button clicked', () => {
    const item = makeItem('FC-TEST', []);
    render(<OpenLoopsPanel featureCode="FC-TEST" items={[item]} />);
    fireEvent.click(screen.getByTestId('add-loop-btn'));
    expect(screen.getByTestId('add-loop-modal')).toBeTruthy();
    expect(screen.getByTestId('add-loop-submit')).toBeTruthy();
  });
});

describe('<OpenLoopsPanel> — parent feature entity link (COMP-COCKPIT-8)', () => {
  beforeEach(() => { localStorageMock.clear(); });

  it('renders parent_feature as a clickable link that triggers navigation', () => {
    const loop = makeLoop({ id: 'loop-pf', parent_feature: 'FC-PARENT' });
    const item = makeItem('FC-TEST', [loop]);
    const openFeature = vi.fn();
    const nav = {
      openItem: vi.fn(), openGate: vi.fn(), openView: vi.fn(), openFeature,
    };
    render(
      <NavigationContext.Provider value={nav}>
        <OpenLoopsPanel featureCode="FC-TEST" items={[item]} />
      </NavigationContext.Provider>
    );
    const link = screen.getByRole('button', { name: 'FC-PARENT' });
    fireEvent.click(link);
    expect(openFeature).toHaveBeenCalledWith('FC-PARENT');
  });

  it('renders parent_feature as plain text without a navigation provider', () => {
    const loop = makeLoop({ id: 'loop-pf2', parent_feature: 'FC-PARENT' });
    const item = makeItem('FC-TEST', [loop]);
    render(<OpenLoopsPanel featureCode="FC-TEST" items={[item]} />);
    expect(screen.getByText('FC-PARENT')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'FC-PARENT' })).toBeNull();
  });
});

it('closing a question asks for the reason and does not go on without one (A10 F8)', async () => {
  const onResolveLoop = vi.fn(async () => {});
  render(<DialogProvider><OpenLoopsPanel featureCode="FC-TEST" items={[makeItem('FC-TEST', [makeLoop({ id: 'loop-why' })])]} onResolveLoop={onResolveLoop} /></DialogProvider>);
  fireEvent.click(screen.getByTestId('resolve-btn-loop-why'));
  const field = await screen.findByPlaceholderText('Reason or evidence');
  const ok = screen.getByTestId('dialog-confirm');
  expect(ok.disabled).toBe(true);
  fireEvent.change(field, { target: { value: 'the check is green' } });
  expect(ok.disabled).toBe(false);
  fireEvent.click(ok);
  await vi.waitFor(() => expect(onResolveLoop).toHaveBeenCalledWith('FC-TEST', 'loop-why', { note: 'the check is green' }));
});

it('keeps the recorded resolution with the original feature and out of the open list', () => {
  const items = [makeItem('FC-TEST', [makeLoop({
    summary: 'What did the check show?',
    resolution: { resolved_at: '2026-12-20T01:00:00Z', resolved_by: 'reviewer', note: 'Verified on the second run' },
  })]), makeItem('FC-OTHER')];
  const { rerender } = render(<OpenLoopsPanel featureCode="FC-TEST" items={items} />);
  expect(screen.queryByText('Verified on the second run')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Resolved loops (1)' }));
  expect(screen.getByText('Verified on the second run')).toBeTruthy();
  expect(screen.getByText('What did the check show?')).toBeTruthy();
  expect(screen.queryByText('2026-12-20T01:00:00Z')).toBeNull();
  expect(screen.getByText(new Date('2026-12-20T01:00:00Z').toLocaleString('en-US')).dateTime).toBe('2026-12-20T01:00:00Z');
  expect(screen.queryByRole('button', { name: 'Resolve' })).toBeNull();
  rerender(<OpenLoopsPanel featureCode="FC-OTHER" items={items} />);
  expect(screen.queryByText('Verified on the second run')).toBeNull();
});

describe('the version and the discussion of a question (B-OL1 to 3)', () => {
  const version = { commit: 'a'.repeat(40), uncommitted: false, plan: '1'.repeat(64) };
  const later = { commit: 'b'.repeat(40), uncommitted: true, plan: null };

  it('shows both, when opened and when closed, and unknown for an old question', () => {
    const items = [makeItem('FC-TEST', [
      { ...makeLoop({ id: 'l-new', summary: 'New one' }), version, discussion: '/?view=sessions' },
      makeLoop({ id: 'l-old', summary: 'Old one' }),
      { ...makeLoop({ id: 'l-done', summary: 'Done one' }), version, resolution: {
        resolved_at: '2026-12-24T01:00:00Z', resolved_by: 'kim', note: 'Settled', version: later, discussion: 'https://example.org/talk/7' } },
      makeLoop({ id: 'l-bad', summary: 'Bad link', resolution: { resolved_at: '2026-12-01T01:00:00Z', resolved_by: 'kim', note: 'x', discussion: 'javascript:alert(1)' } }),
    ])];
    render(<OpenLoopsPanel featureCode="FC-TEST" items={items} />);
    expect(screen.getByTestId('loop-row-l-new').textContent).toContain('Opened about version aaaaaaa, plan 111111');
    expect(screen.getByRole('link', { name: 'Discussion in Compose' }).getAttribute('href')).toBe('/?view=sessions');
    expect(screen.getByTestId('loop-row-l-old').textContent).toContain('Opened about version unknown');
    fireEvent.click(screen.getByRole('button', { name: 'Resolved loops (2)' }));
    expect(screen.getByText('Done one').closest('article').textContent).toContain('Closed about version bbbbbbb with uncommitted changes');
    expect(screen.getByRole('link', { name: 'Discussion on example.org' }).getAttribute('href')).toBe('https://example.org/talk/7');
    expect(screen.getAllByRole('link')).toHaveLength(2);
  });

  it('asks for the discussion as an extra when adding, and stores an address of this Compose without its host', async () => {
    const onAddLoop = vi.fn(async () => {});
    render(<OpenLoopsPanel featureCode="FC-TEST" items={[makeItem('FC-TEST')]} onAddLoop={onAddLoop} />);
    fireEvent.click(screen.getByTestId('add-loop-btn'));
    fireEvent.change(screen.getByTestId('add-loop-summary'), { target: { value: 'Which?' } });
    const link = screen.getByLabelText('Link to the discussion (optional)');
    fireEvent.change(link, { target: { value: 'see chat' } });
    fireEvent.click(screen.getByTestId('add-loop-submit'));
    expect(screen.getByRole('alert').textContent).toContain('web address');
    expect(onAddLoop).not.toHaveBeenCalled();
    fireEvent.change(link, { target: { value: `${window.location.origin}/?view=sessions` } });
    fireEvent.click(screen.getByTestId('add-loop-submit'));
    await vi.waitFor(() => expect(onAddLoop).toHaveBeenCalledWith('FC-TEST', expect.objectContaining({ summary: 'Which?', discussion: '/?view=sessions' })));
  });

  it('starts folded on a phone until somebody opens it, and then stays open', () => {
    const wide = window.innerWidth;
    window.innerWidth = 390;
    try {
      const panel = () => render(<OpenLoopsPanel featureCode="FC-PHONE" items={[makeItem('FC-PHONE', [makeLoop()])]} />);
      const first = panel();
      expect(screen.getByTestId('open-loops-panel-collapsed').textContent).toContain('1');
      fireEvent.click(screen.getByTestId('open-loops-expand-btn'));
      first.unmount();
      panel();
      expect(screen.getByTestId('open-loops-panel')).toBeTruthy();
    } finally { window.innerWidth = wide; }
  });

  it('takes the discussion in the same window as the reason when closing', async () => {
    const onResolveLoop = vi.fn(async () => {});
    render(<DialogProvider><OpenLoopsPanel featureCode="FC-TEST" items={[makeItem('FC-TEST', [makeLoop({ id: 'l1' })])]} onResolveLoop={onResolveLoop} /></DialogProvider>);
    fireEvent.click(screen.getByTestId('resolve-btn-l1'));
    fireEvent.change(await screen.findByPlaceholderText('Reason or evidence'), { target: { value: 'green' } });
    fireEvent.change(screen.getByPlaceholderText('Link to the discussion (optional)'), { target: { value: 'nope' } });
    fireEvent.click(screen.getByTestId('dialog-confirm'));
    expect(screen.getByTestId('dialog-error').textContent).toContain('web address');
    fireEvent.change(screen.getByPlaceholderText('Link to the discussion (optional)'), { target: { value: 'https://example.org/t' } });
    fireEvent.click(screen.getByTestId('dialog-confirm'));
    await vi.waitFor(() => expect(onResolveLoop).toHaveBeenCalledWith('FC-TEST', 'l1', { note: 'green', discussion: 'https://example.org/t' }));
  });
});
