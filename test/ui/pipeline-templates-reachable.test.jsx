/** pipeline-templates-reachable.test.jsx: COMP-V2-ACCEPTANCE-FIXES-1, A05-N7. The templates stay reachable after the first build. */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';

const _state = { gates: [], items: [], resolveGate: null, iterationStates: new Map(), pipelineDraftUnreadable: null };
const wsFetch = vi.fn(async () => ({ ok: true, json: async () => ({ templates: [] }) }));
vi.mock('../../src/components/vision/useVisionStore.js', () => ({ useVisionStore: (sel) => (sel ? sel(_state) : _state) }));
vi.mock('../../src/lib/wsFetch.js', () => ({ wsFetch: (...args) => wsFetch(...args) }));
const { default: PipelineView } = await import('../../src/components/vision/PipelineView.jsx');

const build = (status) => ({ featureCode: 'RT-1', status, currentStepId: 'plan', stepNum: 1, totalSteps: 24, steps: [], flowId: 'run-1' });
const draft = { draftId: 'd1', metadata: { label: 'Small change' }, steps: [] };
const press = (name) => act(async () => { fireEvent.click(screen.getByRole('button', { name })); });

describe('templates after the first build', () => {
  beforeEach(() => { wsFetch.mockClear(); });
  afterEach(cleanup);

  for (const status of ['complete', 'failed', 'running']) {
    it(`opens them over a ${status} build and goes back to it`, async () => {
      render(<PipelineView activeBuild={build(status)} onSelectStep={() => {}} />);
      expect(screen.queryByText('Pipeline Templates')).toBeNull();
      await press('Templates');
      expect(screen.getByText('Pipeline Templates')).toBeTruthy();
      expect(wsFetch.mock.calls.some(([url]) => String(url).includes('/api/pipeline/templates'))).toBe(true);
      await press('Back to the build');
      expect(screen.queryByText('Pipeline Templates')).toBeNull();
      expect(document.body.textContent).toContain('RT-1');
    });
  }

  it('shows the chosen draft, and the build again once the draft is answered', async () => {
    const view = render(<PipelineView activeBuild={build('complete')} onSelectStep={() => {}} />);
    await press('Templates');
    await act(async () => { view.rerender(<PipelineView activeBuild={build('complete')} pipelineDraft={draft} onSelectStep={() => {}} />); });
    expect(document.body.textContent).toContain('Small change');
    await act(async () => { view.rerender(<PipelineView activeBuild={build('complete')} onSelectStep={() => {}} />); });
    expect(screen.queryByText('Pipeline Templates')).toBeNull();
    expect(document.body.textContent).toContain('RT-1');
  });
});
