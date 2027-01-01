/**
 * ended-build-not-running.test.jsx: COMP-V2-ACCEPTANCE-FIXES-1, A09 F3. active-build.json keeps the record of a build after it
 * ended. No screen may read that record as a build at work.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, act, waitFor } from '@testing-library/react';

let _state;
vi.mock('../../src/components/vision/useVisionStore.js', () => ({ useVisionStore: (sel) => (sel ? sel(_state) : _state) }));
vi.mock('../../src/contexts/WorkspaceContext.jsx', () => ({ useWorkspace: () => ({ workspace: { id: 'w', root: '/p/w' }, loading: false }) }));
vi.mock('../../src/lib/wsFetch.js', () => ({ wsFetch: vi.fn(async () => ({ ok: true, json: async () => ({}) })) }));

const { default: PipelineView } = await import('../../src/components/vision/PipelineView.jsx');
const { default: OpsStrip } = await import('../../src/components/cockpit/OpsStrip.jsx');
const { default: ContextSources } = await import('../../src/components/cockpit/ContextSources.jsx');

const build = (status) => ({ featureCode: 'RT-1', status, currentStepId: 'explore_design', stepNum: 1, totalSteps: 24, steps: [], flowId: 'run-1' });
const store = (activeBuild) => ({ activeBuild, gates: [], items: [], recentErrors: [], resolveGate: null, iterationStates: new Map() });

beforeEach(() => { _state = store(null); });
afterEach(cleanup);

describe('the pipeline view', () => {
  it('names a failed build as the last one and where it stopped, with no step at work', () => {
    const { container } = render(<PipelineView activeBuild={build('failed')} onSelectStep={() => {}} />);
    expect(container.textContent).toMatch(/Last build: RT-1/);
    expect(container.textContent).toMatch(/Stopped at: explore_design/);
    expect(container.textContent).not.toMatch(/Active Build|Live:|Current:/);
  });
  it('says needs review of a finished build that Past builds lists that way', () => {
    const { container } = render(<PipelineView activeBuild={{ ...build('complete'), completionHeld: true }} onSelectStep={() => {}} />);
    expect(container.textContent).toMatch(/status: needs review/);
    expect(container.textContent).not.toMatch(/status: complete/);
  });
  it('still shows a running build as the active one', () => {
    const { container } = render(<PipelineView activeBuild={build('running')} onSelectStep={() => {}} />);
    expect(container.textContent).toMatch(/Active Build: RT-1/);
    expect(container.textContent).toMatch(/Current: explore_design/);
  });
  it('draws no step at work and says what is not known when the program of a stopped build is gone (STOPPING)', () => {
    const { container } = render(<PipelineView activeBuild={{ ...build('stopping'), agentsLeft: true }} onSelectStep={() => {}} />);
    expect(container.textContent).toMatch(/One of its agents may still be working/);
    expect(container.textContent).toMatch(/Stopped at: explore_design/);
    expect(container.textContent).not.toMatch(/Current:/);
    expect(container.textContent).toMatch(/Stop again/);
  });
  // A05-N19
  it('says that the steps of a workflow of one\'s own are not known, and shows no standard step', () => {
    const own = { ...build('complete'), currentStepId: null, stepNum: 0, specPath: 'pipelines/local-check.stratum.yaml' };
    const { container } = render(<PipelineView activeBuild={own} onSelectStep={() => {}} />);
    expect(container.textContent).toMatch(/its own workflow\. Compose has no record of its steps/);
    expect(container.textContent).not.toMatch(/Explore Design|Ship Gate/);
  });
});

describe('the strip at the bottom', () => {
  const afterGone = async (status) => {
    _state = store(build(status));
    const view = render(<OpsStrip activeView="dashboard" />);
    _state = store(null);
    await act(async () => { view.rerender(<OpsStrip activeView="graph" />); });
    return view.container.textContent;
  };
  it('does not flash a failed build as done when its record goes away', async () => {
    expect(await afterGone('failed')).not.toMatch(/RT-1/);
  });
  it('still flashes a build that went well', async () => {
    expect(await afterGone('running')).toMatch(/RT-1/);
  });
});

describe('the Stratum card of an item', () => {
  const run = { id: 'run-1', featureCode: 'RT-1', flowName: 'build', status: 'running', updatedAt: '2026-12-24T01:00:00Z' };
  const card = async (builds) => {
    render(<ContextSources featureCode="RT-1" availability={{ stratum: 'yes', cadence: 'no', wiki: 'no' }}
      clients={{ stratum: { listRuns: async () => [run] } }} builds={builds} />);
    await waitFor(() => expect(screen.getByTestId('context-source-stratum').getAttribute('data-state')).toBe('data'));
    return screen.getByTestId('context-source-stratum').textContent;
  };
  it('says failed when Compose recorded the build of that run as failed', async () => {
    expect(await card({ activeBuild: build('failed'), buildHistory: [] })).toMatch(/build · failed/);
  });
  it('takes the history when the active record is another build', async () => {
    expect(await card({ activeBuild: { ...build('running'), flowId: 'run-2' }, buildHistory: [build('aborted')] })).toMatch(/build · aborted/);
  });
  it('says running for a build that was resumed after its failure', async () => {
    expect(await card({ activeBuild: build('running'), buildHistory: [build('failed')] })).toMatch(/build · running/);
  });
});
