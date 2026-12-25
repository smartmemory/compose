/**
 * COMP-UI-AUDIT-FIXES-1: the audit's blockers and broken contracts, each driven through the
 * component or function on the data shape the server really writes.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, renderHook, act } from '@testing-library/react';
import SettingsPanel from '../../src/components/vision/SettingsPanel.jsx';
import { DialogProvider } from '../../src/components/ui/DialogProvider.jsx';
import IdeaboxView from '../../src/components/vision/IdeaboxView.jsx';
import { useIdeaboxStore } from '../../src/components/vision/useIdeaboxStore.js';
import ContextPipelineDots, { getStepStatus, dotIndexOf } from '../../src/components/vision/ContextPipelineDots.jsx';
import ContextSessionsTable from '../../src/components/vision/ContextSessionsTable.jsx';
import { assembleTimeline } from '../../src/components/vision/timelineAssembler.js';
import { computeBuildStateMap } from '../../src/components/vision/graphOpsOverlays.js';
import { itemTrack } from '../../src/lib/itemTrack.js';
import { useRoadmapItems } from '../../src/mobile/hooks/useRoadmapItems.js';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const SETTINGS = {
  policies: {}, iterations: { review: { maxIterations: 10 }, coverage: { maxIterations: 15 } },
  models: {}, ui: { theme: 'light', defaultView: 'day' }, capabilities: { enforcement: 'log' },
};

describe('F12: Settings renders after settings arrive late', () => {
  it('null then loaded renders the form, no hook-order throw', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { rerender } = render(<DialogProvider><SettingsPanel settings={null} onSettingsChange={() => {}} onReset={() => {}} /></DialogProvider>);
    expect(screen.getByText('Loading settings...')).toBeTruthy();
    rerender(<DialogProvider><SettingsPanel settings={SETTINGS} onSettingsChange={() => {}} onReset={() => {}} /></DialogProvider>);
    expect(screen.getByRole('heading', { name: 'Settings' })).toBeTruthy();
    // React 19.3 logs "change in the order of Hooks" for this case instead of throwing
    // "Rendered more hooks"; the old /Rendered more hooks/ alone passed on the unfixed file.
    expect(errors.mock.calls.flat().join(' ')).not.toMatch(/Rendered more hooks|change in the order of Hooks/);
    errors.mockRestore();
  });
});

describe('F6: New idea on the desktop Ideas view', () => {
  const roadmap = { workspace: 'test-ideas', portfolio: false };
  const reset = () => useIdeaboxStore.setState({ roadmap, ideas: [], killed: [], loading: false, error: null, selectedIdeaId: null, filters: { tag: '', status: '', priority: '', search: '' } });

  it('posts the idea to /api/ideabox/ideas and closes', async () => {
    reset();
    const calls = [];
    vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
      calls.push({ url: String(url), method: init.method || 'GET', body: init.body });
      if (init.method === 'POST') return new Response(JSON.stringify({ id: 'IDEA-1', title: 'A new idea' }), { status: 201 });
      return new Response(JSON.stringify({ roadmap, ideas: [], killed: [] }), { status: 200 });
    }));
    render(<IdeaboxView />);
    fireEvent.click(screen.getByTestId('new-idea-button'));
    fireEvent.change(screen.getByLabelText('Idea title'), { target: { value: 'A new idea' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add idea' }));
    await waitFor(() => expect(screen.queryByTestId('new-idea-form')).toBeNull());
    const post = calls.find(c => c.method === 'POST');
    expect(post.url).toContain('/api/ideabox/ideas');
    expect(JSON.parse(post.body)).toEqual({
      title: 'A new idea', description: '', source: 'ui',
      workspace: 'test-ideas', requestKey: expect.stringMatching(/^[a-f0-9]{32}$/),
    });
  });

  it('a refused create keeps the form and shows the server error', async () => {
    reset();
    vi.stubGlobal('fetch', vi.fn(async (_url, init = {}) => (init.method === 'POST'
      ? new Response(JSON.stringify({ error: 'title required' }), { status: 400 })
      : new Response(JSON.stringify({ roadmap, ideas: [], killed: [] }), { status: 200 }))));
    render(<IdeaboxView />);
    fireEvent.click(screen.getByTestId('new-idea-button'));
    fireEvent.change(screen.getByLabelText('Idea title'), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add idea' }));
    expect((await screen.findByRole('alert')).textContent).toBe('title required');
    expect(screen.getByTestId('new-idea-form')).toBeTruthy();
    expect(screen.getByLabelText('Idea title').value).toBe('x');
  });
});

// The shape server/lifecycle-phase-history.js appendPhaseHistory writes.
const entry = (from, to, extra = {}) => ({ phase: to, step: to, from, to, outcome: null, timestamp: extra.t || '2026-11-01T00:00:00.000Z', origin: 'live', ...extra });

describe('row 19: pipeline dots read lifecycle.phaseHistory and currentStepId', () => {
  const shipped = { lifecycle: { featureCode: 'F-1', phaseHistory: [
    entry(null, 'explore_design'), entry('explore_design', 'blueprint'), entry('blueprint', 'plan'),
    entry('plan', 'execute'), entry('execute', 'report'), entry('report', 'docs'), entry('docs', 'ship'), entry('ship', 'complete'),
  ] } };

  it('a shipped feature shows every dot complete (was: every dot pending)', () => {
    const h = shipped.lifecycle.phaseHistory;
    expect(['design', 'blueprint', 'execute', 'review', 'coverage', 'ship'].map(s => getStepStatus(s, h, null, 'F-1')))
      .toEqual(['complete', 'complete', 'complete', 'complete', 'complete', 'complete']);
    render(<ContextPipelineDots item={shipped} activeBuild={null} />);
    fireEvent.click(screen.getByTitle('Ship'));
    expect(screen.getByText('complete')).toBeTruthy();
  });

  it('the running build step lights its dot, by currentStepId and the lifecycle code', () => {
    const h = [entry(null, 'explore_design'), entry('explore_design', 'blueprint')];
    const build = { featureCode: 'F-1', status: 'running', currentStepId: 'plan_review' };
    expect(getStepStatus('execute', h, build, 'F-1')).toBe('active');
    expect(getStepStatus('design', h, build, 'F-1')).toBe('complete');
    expect(getStepStatus('blueprint', h, build, 'F-1')).toBe('pending');
  });

  it('a killed feature marks the dot it died on, a skipped dot is not complete', () => {
    const h = [entry(null, 'explore_design'), entry('explore_design', 'execute'), entry('execute', 'killed')];
    expect(getStepStatus('execute', h, null, 'F-1')).toBe('failed');
    expect(getStepStatus('blueprint', h, null, 'F-1')).toBe('skipped');
    expect(dotIndexOf('design_gate')).toBe(0);
    expect(dotIndexOf('killed')).toBeNull();
  });
});

describe('row 20: the timeline uses the recorded transitions', () => {
  it('recorded history wins; session phase guesses are not added', () => {
    const item = { id: 'i1', lifecycle: { phaseHistory: [
      entry(null, 'explore_design', { t: '2026-11-01T00:00:00.000Z' }),
      entry('explore_design', 'execute', { t: '2026-11-02T00:00:00.000Z', outcome: 'skipped' }),
    ] } };
    const sessions = [{ id: 's1', startedAt: '2026-11-01T10:00:00.000Z', endedAt: '2026-11-01T11:00:00.000Z', phaseAtBind: 'explore_design', phaseAtEnd: 'blueprint' }];
    const phases = assembleTimeline(sessions, [], item).filter(e => e.category === 'phase');
    expect(phases.map(e => e.title)).toEqual(['Phase: explore_design', 'Phase: explore_design → execute']);
    expect(phases[1].severity).toBe('warning');
  });
  it('an item with no recorded history still gets the session inference', () => {
    const sessions = [{ id: 's1', startedAt: '2026-11-01T10:00:00.000Z', endedAt: '2026-11-01T11:00:00.000Z', phaseAtBind: 'explore_design', phaseAtEnd: 'blueprint' }];
    expect(assembleTimeline(sessions, [], { id: 'i1' }).filter(e => e.category === 'phase')).toHaveLength(1);
  });
});

describe('row 22: the Sessions tab asks the server for the feature relation', () => {
  it('requests /api/session/history?featureCode= and lists only what it returns', async () => {
    const urls = [];
    vi.stubGlobal('fetch', vi.fn(async (url) => { urls.push(String(url)); return new Response(JSON.stringify({ sessions: [{ id: 's9', featureCode: 'F-1', source: 'codex' }] }), { status: 200 }); }));
    render(<ContextSessionsTable featureCode="F-1" />);
    expect(await screen.findByText('codex')).toBeTruthy();
    expect(urls[0]).toContain('/api/session/history?featureCode=F-1');
    expect(screen.getByText('Sessions (1)')).toBeTruthy();
  });
  it('a failed read says so instead of "no sessions"', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'boom' }), { status: 500 })));
    render(<ContextSessionsTable featureCode="F-1" />);
    expect((await screen.findByRole('alert')).textContent).toBe('Could not load sessions. Close this item and open it again to try again.'); // the raw text is in the browser console
    expect(screen.queryByText('No sessions for this feature.')).toBeNull();
  });
});

describe('row 23: the track is the stored group', () => {
  it('reads item.group and ignores a Track: line in the description', () => {
    expect(itemTrack({ group: 'Core' })).toBe('core');
    expect(itemTrack({ description: 'Track: ui' })).toBeNull();
  });
});

describe('rows 24 and 25: feature lookups use the stored code only', () => {
  const items = [
    { id: 'a', title: 'Graph overlays rework', lifecycle: { featureCode: 'COMP-UI-1' } },
    { id: 'b', title: 'COMP-UI-12: other', lifecycle: { featureCode: 'COMP-UI-12' } },
    { id: 'c', title: 'downstream', lifecycle: { featureCode: 'COMP-UI-2' } },
  ];
  const connections = [{ fromId: 'a', toId: 'c', type: 'blocks' }];
  it('a build on a lifecycle-coded item whose title is not its code gets its gate colour and blocks downstream', () => {
    const map = computeBuildStateMap({ featureCode: 'COMP-UI-1', status: 'running', currentStepId: 'design_gate' }, items, connections, [{ itemId: 'a' }]);
    expect(map).toEqual({ 'COMP-UI-1': 'gate_pending', 'COMP-UI-2': 'blocked_downstream' });
  });
});

describe('row 29: the phone merges the bare item PATCH returns', () => {
  it('takes the server copy of the item', async () => {
    class WS { constructor() { this.readyState = 1; } send() {} close() {} }
    vi.stubGlobal('WebSocket', WS);
    vi.stubGlobal('fetch', vi.fn(async (url, opts = {}) => {
      if (opts.method === 'PATCH') return { ok: true, status: 200, json: async () => ({ id: 'i1', title: 'Server title', status: 'planned', updatedAt: 'T2' }) };
      return { ok: true, status: 200, json: async () => ({ items: [{ id: 'i1', title: 'Old', status: 'planned' }] }) };
    }));
    const { result } = renderHook(() => useRoadmapItems());
    await waitFor(() => expect(result.current.items).toHaveLength(1));
    let out;
    await act(async () => { out = await result.current.applyOptimisticEdit('i1', { title: '  typed  ' }); });
    expect(out.ok).toBe(true);
    expect(result.current.items[0]).toMatchObject({ title: 'Server title', updatedAt: 'T2' });
  });
});
