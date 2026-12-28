/**
 * COMP-V2-ACCEPTANCE-FIXES-1 N5 on the screen: the refusal of a save stays readable, the edits stay, a save nobody checked says so,
 * and the step form never writes a field name the workflow's format does not have. Real store, real editor, fetch stubbed.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, cleanup } from '@testing-library/react';

const TEXT = `version: 1
contracts:
  Note: { text: string }
flows:
  entry: main
  main:
    input: {}
    output: { from: "\${join.output}", contract: Note }
    steps:
      - { id: join, do: Join, agent: claude, out: Note, attempts: 3, with: { topic: tea } }
`;
const REFUSAL = 'This workflow cannot run. step "join", depends on 1: unknown step colect.';
let saved, answer, approve;
const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body, clone() { return this; } });
globalThis.WebSocket = class { close() {} send() {} };
const stub = () => { globalThis.fetch = vi.fn(async (url, opts = {}) => {
  const u = String(url);
  if (u.includes('/api/pipeline/specs')) return reply({ specs: [{ file: 'demo.stratum.yaml', version: 1, flows: ['main'], tsCompatible: true }] });
  if (u.includes('/api/pipeline/spec?')) return reply({ file: 'demo.stratum.yaml', text: TEXT, hash: 'h1' });
  if (u.includes('/draft/approve')) return approve;
  if (u.includes('/api/pipeline/save')) { saved.push(JSON.parse(opts.body)); return answer; }
  return reply({});
}); };
stub();
vi.mock('../../src/components/vision/PipelineEditorCanvas.jsx', () => ({ default: React.forwardRef(() => <div data-testid="canvas" />) }));
const { useVisionStore } = await import('../../src/components/vision/useVisionStore.js');
const { default: PipelineEditor } = await import('../../src/components/vision/PipelineEditor.jsx');
const { serializeSpec } = await import('../../src/components/vision/pipeline-pane-state.js');
const { default: PipelineView } = await import('../../src/components/vision/PipelineView.jsx');

const store = () => useVisionStore.getState();
const step = () => store().editorModel.flows[0].steps[0];
const told = [];
const listen = (e) => told.push(e.detail);
beforeEach(async () => {
  stub(); saved = []; told.length = 0;
  answer = reply({ ok: true, file: 'demo.stratum.yaml', hash: 'h2', checked: true });
  window.addEventListener('compose:notify', listen);
  await act(() => store().loadSpecForEdit('demo.stratum.yaml'));
});
afterEach(() => { cleanup(); window.removeEventListener('compose:notify', listen); });
const editAndSave = async () => {
  act(() => { store().selectStep('join'); store().updateStep('join', { intent: 'x' }); });
  render(<PipelineEditor />);
  await act(async () => { fireEvent.click(screen.getByTitle('Save spec')); });
};

describe('an edit of the workflow as text', () => {
  it('keeps the built-in contract, which the text does not show, for a save that writes the whole file again', async () => {
    const text = TEXT.replace('Note: { text: string }', 'Note: { text: string }\n  TaskGraph: { tasks: "object[]" }');
    const others = globalThis.fetch;
    globalThis.fetch = vi.fn((url, opts) => (String(url).includes('/api/pipeline/spec?') ? reply({ file: 'demo.stratum.yaml', text, hash: 'h1' }) : others(url, opts)));
    await act(() => store().loadSpecForEdit('demo.stratum.yaml'));
    const shown = serializeSpec(store().editorModel);
    expect(shown).not.toContain('TaskGraph');
    act(() => { store().setYamlBuffer(shown.replace('attempts: 3', 'attempts: 4')); store().flushYaml(); });
    await act(() => store().saveSpec({ force: true }));
    expect(saved.at(-1).model.contracts).toEqual({ Note: { text: 'string' }, TaskGraph: { tasks: 'object[]' } });
  });
});

describe('a refused save', () => {
  it('says why and where, keeps the edits, and goes away with the next good save', async () => {
    answer = reply({ error: REFUSAL }, 422);
    await editAndSave();
    expect((await screen.findByRole('alert')).textContent).toContain(`Not saved. ${REFUSAL}`);
    expect(store().editorDirty).toBe(true);
    expect(step().intent).toBe('x');
    answer = reply({ ok: true, file: 'demo.stratum.yaml', hash: 'h2', checked: true });
    await act(async () => { fireEvent.click(screen.getByTitle('Save spec')); });
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(store().editorDirty).toBe(false);
  });
  it('a save that was not checked is told as one', async () => {
    const notice = 'Saved, but not checked: the workflow check could not be reached.';
    answer = reply({ ok: true, file: 'demo.stratum.yaml', hash: 'h2', checked: false, notice });
    await editAndSave();
    await waitFor(() => expect(told).toContainEqual({ level: 'warn', message: notice }));
  });
  it('an approval tells the reason, not a number', async () => {
    approve = reply({ error: REFUSAL }, 422);
    render(<PipelineView pipelineDraft={{ draftId: 'd1', steps: [] }} onSelectStep={vi.fn()} onRefresh={vi.fn()} />);
    fireEvent.click(screen.getByText('Approve'));
    await waitFor(() => expect(told.some((n) => n.level === 'error' && n.message.includes('unknown step colect'))).toBe(true));
  });
});

describe('the step form of a workflow in the current format', () => {
  it('shows attempts, output and inputs of the file and offers no field the format does not have', async () => {
    act(() => store().selectStep('join'));
    render(<PipelineEditor />);
    expect(screen.getAllByText('Change this in the YAML text.')).toHaveLength(3);
    expect(document.body.textContent).toContain('topic: tea');
    expect(document.querySelector('input[type="number"]')).toBeNull();
    expect(screen.queryByTitle('Add input')).toBeNull();
  });
  it('an agent that is cleared is gone, not an empty name', async () => {
    act(() => store().selectStep('join'));
    render(<PipelineEditor />);
    fireEvent.change(screen.getByDisplayValue('claude'), { target: { value: '' } });
    expect(step().agent).toBeUndefined();
  });
});
