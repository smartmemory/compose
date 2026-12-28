/**
 * open-item-run-follows.test.jsx: COMP-V2-ACCEPTANCE-FIXES-1, C9-G12-14 (K9.2). One item stays open while its build is started,
 * stopped, started again and runs to its end. The Stratum card follows without the item being opened again.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor, act } from '@testing-library/react';

vi.mock('../../src/contexts/WorkspaceContext.jsx', () => ({ useWorkspace: () => ({ workspace: { id: 'w', root: '/p/w' }, loading: false }) }));
const { default: ContextSources } = await import('../../src/components/cockpit/ContextSources.jsx');

const build = (flowId, status, currentStepId = null) => ({ featureCode: 'RT-1', flowId, status, currentStepId });
const run = (id, status, minute) => ({ id, featureCode: 'RT-1', flowName: 'build', status, updatedAt: `2026-12-26T01:0${minute}:00Z` });
let runs = [];
const listRuns = vi.fn(async () => runs);
const clients = { stratum: { listRuns } };
const page = (builds) => <ContextSources featureCode="RT-1" availability={{ stratum: 'yes', cadence: 'no', wiki: 'no' }} clients={clients} builds={builds} />;
const card = () => screen.getByTestId('context-source-stratum').textContent;
const reads = async (text) => { await waitFor(() => expect(card()).toMatch(text)); };

afterEach(() => { cleanup(); runs = []; listRuns.mockClear(); });

describe('the Stratum card of an item that stays open', () => {
  it('follows start, stop, second start and end', async () => {
    const view = render(page({ activeBuild: null, buildHistory: [] }));
    await reads(/No Stratum data for RT-1/);
    runs = [run('run-1', 'running', 1)];
    view.rerender(page({ activeBuild: build('run-1', 'running'), buildHistory: [] }));
    await reads(/build · running/);
    const stopped = build('run-1', 'aborted');
    view.rerender(page({ activeBuild: stopped, buildHistory: [stopped] }));
    await reads(/build · aborted/);
    runs = [run('run-1', 'cancelled', 2), run('run-2', 'running', 3)];
    view.rerender(page({ activeBuild: build('run-2', 'running', 'design'), buildHistory: [stopped] }));
    await reads(/build · running/);
    runs = [run('run-1', 'cancelled', 2), run('run-2', 'completed', 4)];
    view.rerender(page({ activeBuild: null, buildHistory: [stopped, build('run-2', 'complete')] }));
    await reads(/build · completed/);
  });
  it('follows a build that runs beside another one', async () => {
    const other = { ...build('run-9', 'running'), featureCode: 'XX-1' };
    const view = render(page({ activeBuild: other, otherBuilds: [], buildHistory: [] }));
    await reads(/No Stratum data for RT-1/);
    runs = [run('run-1', 'running', 1)];
    view.rerender(page({ activeBuild: other, otherBuilds: [build('run-1', 'running')], buildHistory: [] }));
    await reads(/build · running/);
  });
  it('does not read again for a build of another item, and keeps the old line while it reads', async () => {
    runs = [run('run-1', 'completed', 1)];
    const view = render(page({ activeBuild: null, buildHistory: [] }));
    await reads(/build · completed/);
    view.rerender(page({ activeBuild: { ...build('run-9', 'running'), featureCode: 'XX-1' }, buildHistory: [] }));
    await act(async () => {});
    expect(listRuns).toHaveBeenCalledTimes(1);
    listRuns.mockImplementationOnce(() => new Promise(() => {}));
    view.rerender(page({ activeBuild: build('run-2', 'running'), buildHistory: [] }));
    await waitFor(() => expect(listRuns).toHaveBeenCalledTimes(2));
    expect(card()).toMatch(/build · completed/);
  });
});
