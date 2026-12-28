import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import PipelineView from '../../src/components/vision/PipelineView.jsx';
import ContextStepDetail from '../../src/components/cockpit/ContextStepDetail.jsx';
import { useVisionStore } from '../../src/components/vision/useVisionStore.js';
import { handleVisionMessage } from '../../src/components/vision/visionMessageHandler.js';
import { receiveBuild, refreshBuilds } from '../../src/components/vision/buildReadings.js';
import { sameBuild } from '../../src/lib/stopBuild.js';
import { pendingFlowGate } from '../../src/components/cockpit/notify/gatePublishers.js';

const start = '2026-12-26T04:10:00Z';
const run = {
  featureCode: 'FIX-2', mode: 'bug', status: 'running', currentStepId: 'accept_patch',
  startedAt: start, flowId: 'fix-run', startupId: 'first', steps: [],
};
const newer = { ...run, featureCode: 'FIX-3', flowId: 'another-run', startupId: 'next',
  startedAt: '2026-12-26T04:16:00Z', health_score: 99 };
const approval = { id: 'first-approval', stepId: 'accept_patch', flowId: run.flowId, status: 'pending', createdAt: start };
const scope = { activeBuildWorkspace: 'project', snapshotWorkspace: 'project', connected: true };
const initial = useVisionStore.getState();
afterEach(() => {
  cleanup();
  useVisionStore.setState(initial, true);
});

describe('Live build step selection', () => {
  it('keeps readings from the other builds list when a workflow resumes, never for a new run', () => {
    const observed = { ...run, health_score: 71, tierEvents: [{ tierId: 'T1' }], capabilityEvents: [{ stepId: 'review' }] };
    const previous = { ...scope, activeBuild: newer, otherBuilds: [observed] };
    const between = refreshBuilds(previous, 'project', newer, []);
    const resume = (change, workspace = 'project') => {
      let active;
      handleVisionMessage({ ...run, type: 'buildState', startupId: 'resumed', ...change }, {}, {
        setActiveBuild: update => { active = receiveBuild(between, workspace, update).activeBuild; },
      });
      return active;
    };
    const current = resume({});
    expect(current.health_score).toBe(71);
    expect(current.tierEvents).toEqual(observed.tierEvents);
    expect(current.capabilityEvents).toEqual(observed.capabilityEvents);
    expect(resume({ flowId: 'replacement' }).health_score).toBeUndefined();
    expect(resume({ featureCode: 'OTHER-1' }).health_score).toBeUndefined();
    expect(resume({}, 'different project').health_score).toBeUndefined();
  });

  it('keeps step evidence with its run, including after a refresh or a change of focus', async () => {
    useVisionStore.setState({ ...scope, activeBuild: run, otherBuilds: [newer], gates: [] });
    const target = { ...run, workspaceId: 'project' };
    const panel = render(<ContextStepDetail stepId={run.currentStepId} target={target} />);
    const send = msg => handleVisionMessage(msg, {}, {
      setActiveBuild: update => useVisionStore.setState(s => ({ activeBuild: update(s.activeBuild) })),
      updateOtherBuilds: update => useVisionStore.setState(s => ({ otherBuilds: s.otherBuilds.map(update) })),
    });
    act(() => {
      for (const subtype of ['health_score', 'gate_tier_result', 'capability_violation']) send({
        type: 'system', subtype, flowId: newer.flowId, stepId: run.currentStepId,
        score: 12, tierId: 'T1', passed: false, severity: 'violation', detail: 'Other run only',
      });
    });
    expect(panel.container.textContent).not.toMatch(/Health Score|Capability Findings|Tier Pipeline/);
    const other = useVisionStore.getState().otherBuilds[0];
    expect(other.health_score).toBe(12);
    expect(other.tierEvents[0].flowId).toBe(newer.flowId);
    expect(other.capabilityEvents[0].flowId).toBe(newer.flowId);
    act(() => {
      send({ type: 'system', subtype: 'health_score', flowId: run.flowId, score: 89 });
      send({ type: 'buildState', ...run });
      send({ type: 'system', subtype: 'health_score', score: 21 });
    });
    expect(useVisionStore.getState().activeBuild.health_score).toBe(89);
    expect(panel.container.textContent).toContain('89/100');
    const { health_score, ...withoutScore } = newer;
    act(() => useVisionStore.setState(s => refreshBuilds(s, 'project', withoutScore, [run])));
    expect(panel.container.textContent).toContain('89/100');
    expect(panel.container.textContent).not.toContain('12/100');
    expect(useVisionStore.getState().activeBuild.health_score).toBe(12);
    act(() => useVisionStore.setState(s => refreshBuilds(s, 'another project', withoutScore, [run])));
    expect(useVisionStore.getState().activeBuild.health_score).toBeUndefined();
    expect(useVisionStore.getState().otherBuilds[0].health_score).toBeUndefined();
  });

  it('tracks the same workflow after Resume but never reuses its earlier Stop permission', () => {
    const resumed = { ...run, startupId: 'resumed' };
    useVisionStore.setState({ ...scope, activeBuild: resumed, otherBuilds: [], gates: [] });
    render(<ContextStepDetail stepId={run.currentStepId} target={{ ...run, workspaceId: 'project' }} />);
    expect(screen.queryByText(/no longer in Live builds/)).toBeNull();
    expect(sameBuild(run, resumed)).toBe(false);
    act(() => useVisionStore.setState({ activeBuild: { ...run, flowId: 'different' } }));
    expect(screen.getByText(/no longer in Live builds/)).toBeTruthy();
  });
  it('keeps approvals of older live runs until they end, only in their own workspace', () => {
    const state = { ...scope, activeBuild: newer, otherBuilds: [run], gates: [approval] };
    const pending = overrides => pendingFlowGate({ ...state, ...overrides }, 'project', run.flowId, approval.stepId);
    expect(pending({})).toEqual(approval);
    expect(pending({ otherBuilds: [{ ...run, status: 'complete' }] })).toBeNull();
    expect(pending({ snapshotWorkspace: 'different' })).toBeNull();
    expect(pending({ gates: [approval, { ...approval, id: 'ambiguous' }] })).toBeNull();
  });

  it('follows the exact waiting step across a newer start and never substitutes the new run', async () => {
    useVisionStore.setState({ ...scope, activeBuild: run, otherBuilds: [], gates: [approval] });
    const selected = vi.fn();
    const opened = vi.fn();
    const pipeline = render(<PipelineView activeBuild={run} onSelectStep={selected} />);
    fireEvent.click(screen.getByText('accept patch'));
    const [stepId, target] = selected.mock.calls[0];
    expect(stepId).toBe(approval.stepId);
    expect(target).toMatchObject({ flowId: run.flowId, featureCode: run.featureCode, workspaceId: 'project' });
    pipeline.unmount();
    render(<ContextStepDetail stepId={stepId} target={target} onOpenApproval={opened} />);
    expect(screen.getByText('Waiting for approval')).toBeTruthy();
    await act(async () => useVisionStore.setState({ activeBuild: newer, otherBuilds: [run] }));
    fireEvent.click(screen.getByRole('button', { name: 'Review approval' }));
    expect(opened).toHaveBeenCalledWith(run.flowId, approval.stepId);
    expect(screen.queryByText('99')).toBeNull();
    await act(async () => useVisionStore.setState({ otherBuilds: [] }));
    expect(screen.getByText(/no longer in Live builds/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Review approval' })).toBeNull();
  });

  it('picks the clicked visit of a repeated step and leaves another project blank', () => {
    const active = { ...run, currentStepId: 'final', steps: [
      { id: 'work', status: 'revised', agent: 'earlier' }, { id: 'work', status: 'done', agent: 'later' },
    ] };
    useVisionStore.setState({ ...scope, activeBuild: active, otherBuilds: [], gates: [] });
    const selected = vi.fn();
    const pipeline = render(<PipelineView activeBuild={active} onSelectStep={selected} />);
    fireEvent.click(screen.getAllByText('work')[1]);
    const [stepId, target] = selected.mock.calls[0];
    expect(target).toMatchObject({ position: 1 });
    pipeline.unmount();
    render(<ContextStepDetail stepId={stepId} target={target} />);
    expect(screen.getByText('done')).toBeTruthy();
    expect(screen.queryByText('revised')).toBeNull();
    act(() => useVisionStore.setState({ activeBuildWorkspace: 'other' }));
    expect(screen.getByText(/no longer in Live builds/)).toBeTruthy();
  });
});
