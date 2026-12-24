/**
 * COMP-V2-ACCEPTANCE-FIXES-1 N2: a check that is an object is never shown as or saved as "[object Object]", and no other field of the
 * Flow editor's forms changes the kind of a value it shows. The real panels over a small stand-in store that applies the edits.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { create } from 'zustand';

const useStore = create((set) => ({
  updateStep: (id, patch) => set((s) => {
    const editorModel = structuredClone(s.editorModel);
    Object.assign(editorModel.flows[0].steps.find((step) => step.id === id), patch);
    return { editorModel };
  }),
  setContractField: (name, field, spec) => set((s) => {
    const editorModel = structuredClone(s.editorModel);
    editorModel.contracts[name][field] = spec;
    return { editorModel };
  }),
}));
vi.mock('../../src/components/vision/useVisionStore.js', () => ({ useVisionStore: (selector) => useStore(selector) }));

const { default: StepInspector } = await import('../../src/components/vision/StepInspector.jsx');
const { default: ContractEditor } = await import('../../src/components/vision/ContractEditor.jsx');

const step = (extra = {}) => ({ id: 'write', agent: 'claude', intent: 'Write it', inputs: {}, ensure: [], depends_on: [], _extra: {}, ...extra });
function open(steps, extra = {}) {
  useStore.setState({
    editorModel: { version: 1, contracts: { Page: { title: 'string', kind: 'a|b' } }, _doc: {}, flows: [{ name: 'main', steps }], ...extra },
    editorSelectedFlow: 'main', editorSelectedStep: 'write', editorErrors: { errors: [], warningsByStepId: {} }, editorReadOnly: false,
  });
}
const saved = () => useStore.getState().editorModel.flows[0].steps[0];
const field = (text) => [...document.querySelectorAll('input, textarea')].find((el) => el.value === text);
const type = (from, to) => fireEvent.change(field(from), { target: { value: to } });

describe('values of a step that are not a text', () => {
  beforeEach(() => open([step()]));

  it('a check that is an object is shown as text with its meaning and stays an object when edited', () => {
    open([step({ ensure: [{ file_exists: 'index.html' }, { file_contains: { path: 'a.html', text: 'hello' } }] })]);
    render(<StepInspector />);
    expect(document.body.innerHTML).not.toContain('[object Object]');
    expect(field('file_exists: index.html')).toBeTruthy();
    type('file_exists: index.html', 'file_exists: about.html');
    type('file_contains:\n  path: a.html\n  text: hello', 'file_contains:\n  path: a.html\n  text: goodbye');
    expect(saved().ensure).toEqual([{ file_exists: 'about.html' }, { file_contains: { path: 'a.html', text: 'goodbye' } }]);
  });

  it('touching a check and putting it back leaves it as it was', () => {
    open([step({ ensure: [{ file_exists: 'index.html' }] })]);
    render(<StepInspector />);
    type('file_exists: index.html', 'file_exists index.html'); // the colon is gone for a moment
    expect(saved().ensure).toEqual([{ file_exists: 'index.html' }]);
    expect(screen.getByRole('alert').textContent).toContain('cannot be read yet');
    expect(field('file_exists index.html')).toBeTruthy(); // what was typed stays on screen
    type('file_exists index.html', 'file_exists: index.html');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(saved().ensure).toEqual([{ file_exists: 'index.html' }]);
  });

  it('an expression check is edited as its expression, and a new check of a v1 workflow is one', () => {
    open([step({ ensure: [{ expr: 'result.done == true' }] })]);
    render(<StepInspector />);
    type('result.done == true', 'result.ok == true');
    fireEvent.click(screen.getByTitle('Add ensure'));
    expect(saved().ensure).toEqual([{ expr: 'result.ok == true' }, { expr: '' }]);
    const added = document.querySelectorAll('input[placeholder="expression"]')[1];
    fireEvent.change(added, { target: { value: 'result.n > 1' } });
    expect(saved().ensure[1]).toEqual({ expr: 'result.n > 1' });
  });

  it('a check of an old workflow stays a text', () => {
    open([step({ ensure: ['result.done == true'] })], { version: '0.3' });
    render(<StepInspector />);
    type('result.done == true', 'file_exists: x');
    expect(saved().ensure).toEqual(['file_exists: x']);
  });

  it('inputs keep their kind: a number, a yes/no, a map and a list', () => {
    open([step({ inputs: { n: 3, on: true, map: { a: 1 }, list: ['x', 'y'], ref: '$.input.x' } })]);
    render(<StepInspector />);
    expect(document.body.innerHTML).not.toContain('[object Object]');
    type('3', '34');
    type('true', 'false');
    type('a: 1', 'a: 2');
    type('- x\n- y', '- x\n- z');
    type('$.input.x', '5');
    expect(saved().inputs).toEqual({ n: 34, on: false, map: { a: 2 }, list: ['x', 'z'], ref: '5' });
  });

  it('an input cannot take the name of another one, which would drop that one', () => {
    open([step({ inputs: { a: 'one', b: 'two' } })]);
    render(<StepInspector />);
    const name = field('a');
    fireEvent.change(name, { target: { value: 'b' } });
    fireEvent.blur(name);
    expect(saved().inputs).toEqual({ a: 'one', b: 'two' });
    expect(field('a')).toBeTruthy();
  });

  it('an unknown contract or step in the file is shown as it is, not as (none)', () => {
    open([step({ output_contract: 'Gone', on_fail: 'missing' })]);
    render(<StepInspector />);
    expect([...document.querySelectorAll('select')].map((s) => s.value)).toEqual(['Gone', 'missing']);
  });

  it('a contract field of a v1 workflow is its type text, never spread into letters', () => {
    render(<ContractEditor />);
    const kind = field('a|b');
    fireEvent.change(kind, { target: { value: 'a|b|c' } });
    fireEvent.blur(kind);
    fireEvent.click(screen.getByTitle('Add field'));
    expect(useStore.getState().editorModel.contracts.Page).toEqual({ title: 'string', kind: 'a|b|c', field: 'string' });
  });
});
