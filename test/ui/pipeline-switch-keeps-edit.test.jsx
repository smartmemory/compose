/**
 * COMP-V2-ACCEPTANCE-FIXES-1, flow editor: an edit that is not saved is not dropped when another workflow is chosen.
 * Real store, real editor, fetch stubbed.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, cleanup } from '@testing-library/react';

const text = (step) => `version: 1
contracts:
  Note: { text: string }
flows:
  entry: main
  main:
    input: {}
    output: { from: "\${${step}.output}", contract: Note }
    steps:
      - { id: ${step}, do: Work, agent: claude, out: Note }
`;
const A = 'first.stratum.yaml', B = 'second.stratum.yaml';
const FILES = { [A]: text('one'), [B]: text('two') };
let saves, answerSave;
const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body, clone() { return this; } });
globalThis.WebSocket = class { close() {} send() {} };
globalThis.fetch = vi.fn(async (url, opts = {}) => {
  const u = String(url);
  if (u.includes('/api/pipeline/specs')) return reply({ specs: [A, B].map((file) => ({ file, version: 1, flows: ['main'], tsCompatible: true })) });
  if (u.includes('/api/pipeline/spec?')) { const f = decodeURIComponent(u.split('file=')[1]); return reply({ file: f, text: FILES[f], hash: 'hash-' + f }); }
  if (u.includes('/api/pipeline/save')) { saves.push(JSON.parse(opts.body)); return answerSave(); }
  return reply({});
});
vi.mock('../../src/components/vision/PipelineEditorCanvas.jsx', () => ({ default: React.forwardRef(() => <div data-testid="canvas" />) }));
const { useVisionStore } = await import('../../src/components/vision/useVisionStore.js');
const { default: PipelineEditor } = await import('../../src/components/vision/PipelineEditor.jsx');
const store = () => useVisionStore.getState();
const step = () => store().editorModel.flows[0].steps[0];
const choose = async (file) => {
  await act(async () => { fireEvent.change(screen.getByTestId('spec-picker'), { target: { value: file } }); });
  await waitFor(() => expect(store().editorSpecFile).toBe(file));
};

beforeEach(async () => {
  saves = []; answerSave = () => reply({ ok: true, hash: 'saved', checked: true });
  useVisionStore.setState({ editorAside: {}, editorSpecFile: null, editorModel: null, editorDirty: false });
  await act(() => store().loadSpecForEdit(A));
  await act(async () => { render(<PipelineEditor />); });
});
afterEach(cleanup);
const edit = (words = 'my edit') => act(() => store().updateStep('one', { intent: words }));

describe('choosing another workflow with an unsaved edit', () => {
  it('keeps the edit, says so, and gives it back with the version it was read at', async () => {
    edit();
    await choose(B);
    expect(step().id).toBe('two');
    expect(store().editorDirty).toBe(false);
    expect(screen.getByTestId('kept-edits').textContent).toContain('first');
    expect(screen.getByTestId('kept-edits').textContent).not.toContain('.yaml');
    await act(async () => { fireEvent.click(screen.getByText('Go back to it')); });
    expect(store().editorSpecFile).toBe(A);
    expect(step().intent).toBe('my edit');
    expect(store().editorDirty).toBe(true);
    expect(store().editorSpecHash).toBe('hash-' + A);
    expect(screen.queryByTestId('kept-edits')).toBeNull();
  });
  it('gives it back when the workflow is chosen again in the list, also with an edit in both', async () => {
    edit();
    await choose(B);
    act(() => store().updateStep('two', { intent: 'other edit' }));
    await choose(A);
    expect(step().intent).toBe('my edit');
    await choose(B);
    expect(step().intent).toBe('other edit');
  });
  it('keeps text of the YAML pane that cannot be read yet', async () => {
    act(() => store().setYamlBuffer('version: [1'));
    await choose(B);
    expect(store().editorYamlBuffer).toBeNull();
    await choose(A);
    expect(store().editorYamlBuffer).toBe('version: [1');
  });
  it('drops it only when asked to', async () => {
    edit();
    await choose(B);
    await act(async () => { fireEvent.click(screen.getByText('Drop it')); });
    await choose(A);
    expect(step().intent).toBe('Work');
  });
  it('says nothing when nothing was edited', async () => {
    await choose(B);
    expect(screen.queryByTestId('kept-edits')).toBeNull();
  });
  it('reload on a conflict still throws the edit away', async () => {
    edit();
    await act(() => store().resolveConflict('reload'));
    expect(step().intent).toBe('Work');
    expect(screen.queryByTestId('kept-edits')).toBeNull();
  });
  it('a save answered after the switch leaves the workflow now open alone', async () => {
    edit();
    let answer;
    answerSave = () => new Promise((done) => { answer = done; });
    let saving;
    act(() => { saving = store().saveSpec(); });
    await choose(B);
    await act(async () => { answer(reply({ ok: true, hash: 'saved-first', checked: true })); await saving; });
    expect(step().id).toBe('two');
    expect(store().editorSpecHash).toBe('hash-' + B);
    expect(screen.queryByTestId('kept-edits')).toBeNull();
  });
});
