/**
 * builder-import-yaml.test.jsx: COMP-V2-ACCEPTANCE-FIXES-1, A05-N3 and N4. The builder's Import takes the workflow's own YAML, and the
 * browser asks before a reload drops an unsaved edit, also one the pane left behind.
 */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import StratumBuilderPane from '../../src/components/cockpit/StratumBuilderPane.jsx';
import { builderMemory } from '../../src/components/cockpit/builderMemory.js';

const linked = typeof __STRATUM_UI__ !== 'undefined' && __STRATUM_UI__;
const YAML_TEXT = 'version: 1 # mine\ncontracts: {}\nflows:\n  entry: main\n  main:\n    steps:\n      - id: write\n        do: write it\n';
// The same workflow as JSON, which Import always took: the N4 case does not depend on N3.
const JSON_TEXT = JSON.stringify({ version: 1, contracts: {}, flows: { entry: 'main', main: { steps: [{ id: 'write', do: 'write it' }] } } });
const client = { saveSpec: vi.fn(async (name) => ({ ok: true, name, created: true })) };
const leaves = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
function importText(text) {
  fireEvent.click(screen.getByRole('button', { name: /Import/ }));
  fireEvent.change(screen.getByRole('dialog').querySelector('textarea'), { target: { value: text } });
  fireEvent.click([...screen.getByRole('dialog').querySelectorAll('button')].find((b) => b.textContent.trim() === 'Import'));
}

describe.skipIf(!linked)('the builder pane', () => {
  afterEach(cleanup);

  it('imports YAML, and says in plain words when the text cannot be read', async () => {
    const { container } = render(<StratumBuilderPane client={client} />);
    importText(YAML_TEXT);
    expect(container.querySelector('[data-step-id="write"]')).not.toBeNull();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    importText('version: [1');
    expect(screen.getByRole('dialog').textContent).toContain('This text is not valid YAML or JSON. Nothing was imported.');
  });

  it('asks before leaving while an edit is unsaved, on screen or not, and not after a save', async () => {
    const memory = builderMemory('desk');
    let pane = render(<StratumBuilderPane client={client} memory={memory} />);
    expect(leaves()).toBe(true); // nothing edited: the page just goes
    importText(JSON_TEXT);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(leaves()).toBe(false);
    pane.unmount(); // another room: the edit waits in the memory
    expect(leaves()).toBe(false);
    pane = render(<StratumBuilderPane client={client} memory={memory} />);
    fireEvent.change(screen.getByTestId('builder-save-name'), { target: { value: 'mine' } });
    fireEvent.click(screen.getByTestId('builder-save'));
    await screen.findByText(/Saved mine/);
    expect(leaves()).toBe(true);
  });
});
