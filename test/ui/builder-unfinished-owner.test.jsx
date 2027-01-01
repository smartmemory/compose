import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import StratumBuilderPane from '../../src/components/cockpit/StratumBuilderPane.jsx';
import { freshDoc } from '../../src/components/cockpit/builderMemory.js';
import { linked, field, input, saved, settle } from './builder-pane-helpers.js';

const raw = '{"text": "belongs to the first';
// Two workflows with the same flow, step and field names.
function workflow(entry) {
  const doc = freshDoc();
  const blank = doc.flows.main;
  doc.flows = { entry, main: structuredClone(blank), helper: structuredClone(blank) };
  doc.flows.helper.steps = [{ id: 'shared', set: {}, out: 'Result' }];
  return doc;
}
const client = {
  listSpecs: async () => [{ name: 'second' }],
  readSpec: async () => workflow('helper'),
  saveSpec: async () => ({ ok: true }),
};
const renderPane = memory => render(<StratumBuilderPane memory={memory} client={client} />);

function leaveHalfTyped(memory) {
  const pane = renderPane(memory);
  input(field('switch flow'), 'helper');
  fireEvent.click(pane.container.querySelector('[data-step-id="shared"]'));
  input(field('field set'), raw);
  pane.unmount();
}
const kept = () => [...document.querySelectorAll('details')].map(el => el.textContent).join(' ');

describe.skipIf(!linked)('unfinished text stays with the workflow it was typed in', () => {
  afterEach(cleanup);

  it('is not put into another workflow with the same flow, step and field', async () => {
    const memory = saved('first', workflow('main'));
    leaveHalfTyped(memory);
    const back = renderPane(memory);
    expect(kept()).toContain(raw);
    await settle();
    input(field('Open saved pipeline'), 'second');
    await settle();
    expect(screen.getByTestId('builder-status').textContent).toBe('Opened second');
    back.unmount();
    const again = renderPane(memory);
    expect([...screen.getByTestId('flow-builder').querySelectorAll('textarea')].map(el => el.value)).not.toContain(raw);
    expect(kept()).toContain(raw);

    // It fits nowhere, so the page asks at every exit, until the text, shown beside the button, is discarded.
    const asks = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
    expect(asks()).toBe(true);
    const unread = document.querySelector('details');
    expect(unread.open).toBe(false);
    fireEvent.click(unread.querySelector('button'));
    expect(kept()).not.toContain(raw);
    expect(asks()).toBe(false);
    again.unmount();
    renderPane(memory);
    expect(kept()).not.toContain(raw);
  });

  it('still returns to its own field', () => {
    const memory = saved('first', workflow('helper'));
    const pane = renderPane(memory);
    fireEvent.click(pane.container.querySelector('[data-step-id="shared"]'));
    input(field('field set'), raw);
    pane.unmount();
    renderPane(memory);
    expect(field('field set').value).toBe(raw);
  });
});
