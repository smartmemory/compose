/**
 * pipeline-step-names.test.jsx: COMP-V2-ACCEPTANCE-FIXES-1. A05-N5: a step that starts no agent is called what it is, on the canvas and in
 * its form. A05-N6: the flow editor says which step is wrong and what about it, not only how many errors there are.
 */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { specToModel, validateFlow } from '../../src/lib/pipeline-model.js';
import { stepLabel } from '../../src/components/vision/PipelineEditorCanvas.jsx';

// The label function is the real one, only the drawing is replaced: jsdom has no canvas.
vi.mock('../../src/components/vision/PipelineEditorCanvas.jsx', async (real) => ({
  ...(await real()), default: React.forwardRef(() => <div data-testid="canvas" />),
}));
globalThis.WebSocket = class { close() {} send() {} };
globalThis.fetch = vi.fn(async () => { const r = { ok: true, status: 200, json: async () => ({}) }; r.clone = () => r; return r; });
const { useVisionStore } = await import('../../src/components/vision/useVisionStore.js');
const { default: StepInspector } = await import('../../src/components/vision/StepInspector.jsx');
const { default: PipelineEditor } = await import('../../src/components/vision/PipelineEditor.jsx');

const open = (steps) => {
  const model = specToModel({ version: 1, contracts: {}, flows: { entry: 'main', main: { steps } } });
  act(() => useVisionStore.setState({
    editorSpecFile: 'try.stratum.yaml', editorModel: model, editorVersion: 1, editorSelectedFlow: 'main', editorSelectedStep: steps[0].id,
    editorErrors: validateFlow(model, 'main'), editorReadOnly: false,
  }));
  return model;
};
afterEach(cleanup);

describe('A05-N5', () => {
  const steps = [
    [{ id: 'facts', set: { a: '1' } }, 'set values'],
    [{ id: 'ask', gate: { on_approve: null, on_revise: null, on_kill: null } }, 'gate'],
    [{ id: 'check', evaluate: { command: 'true', timeout_ms: 1000 } }, 'command'],
  ];
  it.each(steps)('%o is called by its kind', (step, words) => {
    const model = open([step]);
    const label = stepLabel(model.flows[0].steps[0], model);
    expect(label).toContain(words);
    expect(label).not.toContain('agent');
    render(<StepInspector />);
    expect(document.body.textContent).toContain(words);
    expect(document.querySelector('input[placeholder="claude"]')).toBeNull();
  });
});

describe('A05-N6', () => {
  it('names the steps of a circle and the step that is not there', async () => {
    open([{ id: 'write', do: 'x', after: ['check'] }, { id: 'check', do: 'x', after: ['write', 'ghost'] }]);
    render(<PipelineEditor />);
    await act(async () => {});
    const text = screen.getByTestId('validation-errors').textContent;
    expect(text).toMatch(/"write" and "check".*wait for each other in a circle|"check" and "write".*wait for each other in a circle/);
    expect(text).toContain('Step "check" waits for "ghost"');
  });
});
