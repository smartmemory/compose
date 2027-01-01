import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import StratumBuilderPane from '../../src/components/cockpit/StratumBuilderPane.jsx';
import { freshDoc } from '../../src/components/cockpit/builderMemory.js';
import { linked, button, field, input, saved, settle } from './builder-pane-helpers.js';

function slowHost() {
  const sent = [], replies = [];
  const saveSpec = (name, doc, version) => new Promise((resolve, reject) => {
    sent.push({ name, version });
    replies.push({ resolve, reject });
  });
  return { sent, replies, client: { versionedSpecs: true, saveSpec } };
}
const ok = { ok: true, name: 'project', version: 'next-disk', workflowVersion: 'next-workflow' };

// Save, leave, come back, rename and press New before the answer.
function renameDuringSave(host) {
  const memory = saved();
  const pane = render(<StratumBuilderPane memory={memory} client={host.client} />);
  fireEvent.click(button('add set step'));
  fireEvent.click(button('Save'));
  pane.unmount();
  render(<StratumBuilderPane memory={memory} client={host.client} />);
  input(field('Pipeline name'), 'renamed');
  fireEvent.click(button('New'));
  return memory;
}

describe.skipIf(!linked)('a rename during a slow save', () => {
  afterEach(cleanup);

  it('keeps a name typed during the save when nothing else changed, apart from the saved file', async () => {
    const host = slowHost();
    renameDuringSave(host);
    expect(screen.getByTestId('builder-aside').textContent).toBe('Saving of project');
    host.replies[0].resolve(ok);
    await settle();
    expect(screen.getByTestId('builder-aside').textContent).toBe('Bring back my unsaved edit of renamed');
    // The new name exists nowhere else, so the page asks before it is lost.
    expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(false);
    fireEvent.click(screen.getByTestId('builder-aside'));
    expect(field('Pipeline name').value).toBe('renamed');
    expect(screen.getByTestId('builder-source').textContent).toContain('project');
    expect(screen.getByTestId('builder-source').textContent).toContain('next-w');
    fireEvent.click(button('Save'));
    expect(host.sent[1]).toEqual({ name: 'renamed', version: null });
  });

  it('labels the saved copy with the name that was sent when the name was put back', async () => {
    const host = slowHost();
    const memory = saved();
    const pane = render(<StratumBuilderPane memory={memory} client={host.client} />);
    fireEvent.click(button('add set step'));
    fireEvent.click(button('Save'));
    pane.unmount();
    render(<StratumBuilderPane memory={memory} client={host.client} />);
    input(field('Pipeline name'), 'renamed');
    input(field('Pipeline name'), 'project');
    fireEvent.click(button('New'));
    expect(screen.getByTestId('builder-aside').textContent).toBe('Saving of project');
    host.replies[0].resolve(ok);
    await settle();
    expect(screen.getByTestId('builder-aside').textContent).toBe('Bring back saved copy of project');
    fireEvent.click(screen.getByTestId('builder-aside'));
    expect(field('Pipeline name').value).toBe('project');
    fireEvent.click(button('Save'));
    expect(host.sent[1]).toEqual({ name: 'project', version: 'next-disk' });
  });

  it('uses the sent name in the list while more than one edit is set aside', () => {
    const host = slowHost();
    const memory = saved();
    memory.drafts = [{ ...saved('older'), saved: false }];
    const pane = render(<StratumBuilderPane memory={memory} client={host.client} />);
    fireEvent.click(button('add set step'));
    fireEvent.click(button('Save'));
    pane.unmount();
    render(<StratumBuilderPane memory={memory} client={host.client} />);
    input(field('Pipeline name'), 'renamed');
    fireEvent.click(button('New'));
    const options = [...screen.getByTestId('builder-aside').querySelectorAll('option')].map(el => el.textContent);
    expect(options).toContain('2. project (saving)');
  });

  it('names the sent workflow when the save cannot be confirmed', async () => {
    const host = slowHost();
    renameDuringSave(host);
    host.replies[0].reject(new Error('lost'));
    await settle();
    expect(screen.getByRole('alert').textContent).toContain('earlier save of project.');
  });

  it('keeps the new name on a newer unsent edit without giving it the sent file version', async () => {
    const host = slowHost();
    const memory = saved();
    const pane = render(<StratumBuilderPane memory={memory} client={host.client} />);
    fireEvent.click(button('add set step'));
    fireEvent.click(button('Save'));
    pane.unmount();
    render(<StratumBuilderPane memory={memory} client={host.client} />);
    input(field('Pipeline name'), 'renamed');
    fireEvent.click(button('add gate step'));
    fireEvent.click(button('New'));
    host.replies[0].resolve(ok);
    await settle();
    expect(screen.getByTestId('builder-aside').textContent).toBe('Bring back my unsaved edit of renamed');
    fireEvent.click(screen.getByTestId('builder-aside'));
    fireEvent.click(button('Save'));
    expect(host.sent[1]).toEqual({ name: 'renamed', version: null });
  });
});
