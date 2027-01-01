// A real builder and its in-memory document. No server writes happen in these tests.
// The write-through cases use the production client and disposable server in Chrome.
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import StratumBuilderPane from '../../src/components/cockpit/StratumBuilderPane.jsx';
import { docText, freshDoc } from '../../src/components/cockpit/builderMemory.js';
import { createStratumDataClient } from '../../src/lib/clients/stratum.js';

const linked = typeof __STRATUM_UI__ !== 'undefined' && __STRATUM_UI__;
const { saveSpec, versionedSpecs } = createStratumDataClient();
const renderPane = memory => render(<StratumBuilderPane memory={memory} client={{ saveSpec, versionedSpecs }} />);
const button = name => screen.getByRole('button', { name });
const field = name => screen.getByLabelText(name);
const input = (el, value) => fireEvent.change(el, { target: { value } });
const startNew = () => fireEvent.click(button('New'));
function leave() {
  let canLeave;
  act(() => { canLeave = window.dispatchEvent(new Event('beforeunload', { cancelable: true })); });
  return canLeave;
}

function original() {
  const doc = freshDoc();
  doc.flows.main.steps = [{ id: 'original', set: {}, out: 'Result' }];
  const source = { name: 'project', version: 'disk-version', workflowVersion: 'workflow-version' };
  return { doc, name: source.name, source, clean: docText(doc) };
}

function paste(text) {
  fireEvent.click(button('Import'));
  const dialog = within(screen.getByRole('dialog'));
  input(dialog.getByLabelText('import text'), text);
  fireEvent.click(dialog.getByRole('button', { name: 'Import' }));
}

function checkUnbound() {
  expect(field('Pipeline name').value).toBe('');
  expect(screen.queryByTestId('builder-source')).toBeNull();
  expect(button('Save').disabled).toBe(true);
}

describe.skipIf(!linked)('New and Import start separate workflows', () => {
  afterEach(cleanup);

  it('detaches a clean source without forcing a meaningless restore', () => {
    const memory = original();
    const pane = renderPane(memory);
    startNew();
    checkUnbound();
    expect(screen.queryByTestId('builder-aside')).toBeNull();
    expect(leave()).toBe(true);
    pane.unmount();
    expect(memory.doc).toEqual(freshDoc());
    expect(memory.source).toBeNull();
  });

  it('keeps a just-typed change and an import through further switches and remounts', () => {
    const memory = original();
    const source = memory.source;
    const pane = renderPane(memory);
    fireEvent.click(button('add set step'));
    field('field id').focus();
    input(field('field id'), 'typed');
    paste(JSON.stringify({ spec: original().doc }).replace('original', 'pasted'));
    checkUnbound();
    expect(pane.container.querySelector('[data-step-id="pasted"]')).toBeTruthy();
    expect(leave()).toBe(false);
    startNew();
    checkUnbound();
    expect(leave()).toBe(false);
    pane.unmount();
    expect(memory.drafts).toHaveLength(2);
    const back = renderPane(memory);
    input(field('Bring back an unsaved edit'), '0');
    expect(field('Pipeline name').value).toBe('project');
    expect(back.container.querySelector('[data-step-id="typed"]')).toBeTruthy();
    expect(screen.getByTestId('builder-source').textContent).toContain('workflow-v');
    fireEvent.click(screen.getByTestId('builder-aside'));
    checkUnbound();
    expect(back.container.querySelector('[data-step-id="pasted"]')).toBeTruthy();
    back.unmount();
    expect(memory.drafts[0].source).toEqual(source);
    expect(memory.drafts[0].doc.flows.main.steps.at(-1).id).toBe('typed');
  });

  it('rejects a bad import before switching the file, and protects even an empty import', () => {
    const pane = renderPane(original());
    paste('version: 1\nflows: {}');
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText(/does not name a flow/)).toBeTruthy();
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
    expect(field('Pipeline name').value).toBe('project');
    expect(pane.container.querySelector('[data-step-id="original"]')).toBeTruthy();
    expect(screen.queryByTestId('builder-aside')).toBeNull();
    paste(JSON.stringify(freshDoc()));
    checkUnbound();
    expect(leave()).toBe(false);
    startNew();
    expect(screen.getByTestId('builder-aside')).toBeTruthy();
  });

  it('leaves an uncommitted invalid field in place', () => {
    renderPane(original());
    input(field('field contracts'), '{');
    fireEvent.blur(field('field contracts'));
    startNew();
    expect(screen.getByRole('alert').textContent).toMatch(/invalid JSON/);
    expect(field('field contracts').value).toBe('{');
    expect(field('Pipeline name').value).toBe('project');
    fireEvent.click(button('Import'));
    expect(screen.queryByRole('dialog')).toBeNull();
    input(field('field contracts'), '{}');
    fireEvent.blur(field('field contracts'));
    startNew();
    checkUnbound();
  });
});

describe.skipIf(!linked)('workflow ownership under alternate input methods', () => {
  afterEach(cleanup);

  it('identifies New by its control even inside translated page markup', () => {
    const pane = renderPane(original());
    fireEvent.click(button('add set step'));
    const translated = document.createElement('font');
    translated.textContent = 'Nuevo';
    button('New').replaceChildren(translated);
    fireEvent.click(translated);
    checkUnbound();
    fireEvent.click(screen.getByTestId('builder-aside'));
    expect(field('Pipeline name').value).toBe('project');
    expect(pane.container.querySelector('[data-step-id="original"]')).toBeTruthy();
  });

  it('preserves the focused JSON text on a click with no blur, reload and pane switch', () => {
    const memory = original();
    const pane = renderPane(memory);
    const draft = '{"partial":';
    const inputBox = field('field contracts');
    inputBox.focus();
    input(inputBox, draft);
    expect(leave()).toBe(false);
    fireEvent.click(button('Import'));
    expect(screen.queryByRole('dialog')).toBeNull();
    startNew();
    expect(inputBox.value).toBe(draft);
    expect(field('Pipeline name').value).toBe('project');
    pane.unmount();
    renderPane(memory);
    expect(field('field contracts').value).toBe(draft);
    expect(leave()).toBe(false);
    input(field('field contracts'), '{}');
    fireEvent.blur(field('field contracts'));
    startNew();
    checkUnbound();
  });

  it('never returns a valid imported document to Stratum when replacement is refused', async () => {
    const { readWorkflowText } = await import('../../src/components/cockpit/builderDocuments.js');
    expect(() => readWorkflowText(JSON.stringify(freshDoc()), () => false)).toThrow(/finish/i);
  });
});
