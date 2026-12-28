/** What a step will run on, shown under its agent in the workflow editor (COMP-ROOM-FLEET, B-RC). */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';

let _state;
let answer;
const wsFetch = vi.fn(async () => answer());
vi.mock('../../src/lib/wsFetch.js', () => ({ wsFetch: (...args) => wsFetch(...args), getWorkspaceId: () => 'w' }));
vi.mock('../../src/components/vision/useVisionStore.js', () => ({
  useVisionStore: (selector) => (typeof selector === 'function' ? selector(_state) : _state),
}));
const { default: StepInspector } = await import('../../src/components/vision/StepInspector.jsx');

const HASH = 'a'.repeat(64);
const from = (layer, source) => ({ layer, source });
const FACTS = {
  runner: { value: 'claude', from: from('flow', 'this step in the flow') },
  account: { value: 'work', from: from('env', 'CLAUDE_CONFIG_DIR'), default: 'default sign-in on this computer' },
  protocol: { value: 'Claude Agent SDK', from: from('enforced', 'fixed by this runner') },
  model: { value: 'claude-opus-5-6', from: from('profile', "the flow's saved agent profile"), default: 'claude-sonnet-5-6' },
  effort: { value: 'unknown', reason: 'No effort is set. The runner uses its own, and Stratum cannot read it.' },
  tools: { value: ['Read', 'Grep'], without: ['Bash'], from: from('profile', "the flow's saved agent profile") },
  access: { value: 'unknown', reason: 'Claude has no fixed limit for files. Its tools and permission rules decide.' },
  network: { value: 'unknown', reason: 'Claude has no fixed limit for the network. Its tools and permission rules decide.' },
  approval: { value: 'never asks, everything else is refused', from: from('enforced', 'fixed by this runner') },
  lookedUpAt: '2026-12-24T12:00:00.000Z',
};
const STEPS = [
  { id: 'look', agent: 'claude', intent: 'Look', inputs: {}, ensure: [], depends_on: [], _extra: {} },
  { id: 'ask', intent: '', inputs: {}, ensure: [], depends_on: [], _extra: { gate: { kind: 'human' } } },
  { id: 'many', intent: '', inputs: {}, ensure: [], depends_on: [], _extra: { fanout: { steps: [{ agent: 'claude' }, {}] } } },
];
const good = (over = {}) => ({ file: 'try.stratum.yaml', hash: HASH, lookedUpAt: FACTS.lookedUpAt, flows: { main: {
  look: [{ stage: 0, agent: 'claude', facts: FACTS }],
  ask: [{ stage: 0, agent: null, facts: null, note: 'A person decides here, no agent runs.' }],
  many: [{ stage: 0, agent: 'claude', facts: FACTS }, { stage: 1, agent: null, facts: FACTS }],
} }, ...over });
const ok = (data) => () => ({ ok: true, status: 200, json: async () => data });
const show = (over = {}) => {
  _state = {
    editorModel: { version: 1, contracts: {}, _doc: {}, flows: [{ name: 'main', steps: STEPS }] },
    editorSpecFile: 'try.stratum.yaml', editorSpecHash: HASH, editorSelectedFlow: 'main', editorSelectedStep: 'look',
    editorErrors: { errors: [], warningsByStepId: {} }, editorReadOnly: false, updateStep: vi.fn(), renameStep: vi.fn(), ...over,
  };
  return render(<StepInspector />);
};
const panel = () => screen.getByTestId('runner-facts').textContent;

describe('what a step runs on', () => {
  beforeEach(() => { wsFetch.mockClear(); answer = ok(good()); });
  afterEach(cleanup);

  it('shows every fact, where it is set, what it would be otherwise, and when it was looked up', async () => {
    show();
    await waitFor(() => expect(panel()).toContain('claude-opus-5-6'));
    const text = panel();
    expect(text).toContain('Saved file try.stratum.yaml, version aaaaaaaaaa.');
    for (const label of ['Runner', 'Account', 'Started through', 'Model', 'Effort', 'Tools', 'Files', 'Network', 'Approval']) expect(text).toContain(label);
    expect(text).toContain("the flow's saved agent profile, otherwise claude-sonnet-5-6");
    expect(text).toContain('Read, Grep, without Bash');
    expect(text).toContain(new Date(FACTS.lookedUpAt).toLocaleTimeString());
    expect(wsFetch).toHaveBeenCalledTimes(1);
    expect(wsFetch.mock.calls[0][0]).toBe('/api/pipeline/runners?file=try.stratum.yaml');
  });

  it('says unknown with the reason for what the runner cannot tell', async () => {
    show();
    await waitFor(() => expect(panel()).toContain('unknownNo effort is set.'));
  });

  it('a step without an agent says who decides, a fan-out shows each part', async () => {
    show({ editorSelectedStep: 'ask' });
    await waitFor(() => expect(panel()).toContain('A person decides here, no agent runs.'));
    expect(panel()).not.toContain('Looked up');
    cleanup();
    show({ editorSelectedStep: 'many' });
    await waitFor(() => expect(panel()).toContain('Part 2 of 2'));
  });

  it('an agent that is not saved yet is not answered with the old facts', async () => {
    const steps = [{ ...STEPS[0], agent: 'codex' }, ...STEPS.slice(1)];
    show({ editorModel: { version: 1, contracts: {}, _doc: {}, flows: [{ name: 'main', steps }] } });
    await waitFor(() => expect(panel()).toContain('Save the workflow to see what this step runs on.'));
    expect(panel()).not.toContain('claude-opus-5-6');
  });

  it('another version of the file, no lookup and a failed request each say so', async () => {
    answer = ok(good({ hash: 'b'.repeat(64) }));
    show();
    await waitFor(() => expect(panel()).toContain('The saved workflow changed since you opened it.'));
    expect(panel()).toContain('Saved file try.stratum.yaml, version bbbbbbbbbb. You opened version aaaaaaaaaa.');
    cleanup();
    answer = ok(good({ lookedUpAt: null, flows: {}, why: 'The installed Stratum could not look this up. Updating Stratum may help.' }));
    show();
    await waitFor(() => expect(panel()).toContain('unknown. The installed Stratum could not look this up.'));
    cleanup();
    answer = () => ({ ok: false, status: 500, json: async () => ({}) });
    show();
    await waitFor(() => expect(panel()).toContain('unknown. It could not be looked up right now.'));
  });
});
