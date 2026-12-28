/**
 * COMP-V2-GAPS-WAVE-2 (B-SV1): the list of saved workflows in the builder pane says version, project and who may start or
 * change each one, and the builder names the same version for the one that is open.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import StratumBuilderPane from '../../src/components/cockpit/StratumBuilderPane.jsx';

const linked = typeof __STRATUM_UI__ !== 'undefined' && __STRATUM_UI__;
const doc = { version: 1, contracts: { Result: { summary: 'string' } }, flows: { entry: 'main', main: { input: {}, output: { from: 'a', contract: 'Result' }, steps: [{ id: 'a', do: 'write it', agent: 'claude' }] } } };
const VERSION = '0123456789abcdef'.repeat(4);
const everyone = { who: 'everyone', why: null };
const rows = [
  { name: 'good', updatedAt: '2026-12-24T01:00:00Z', workflowVersion: VERSION, project: { name: 'paper-lane' }, access: { start: everyone, change: everyone } },
  { name: 'broken', updatedAt: '2026-12-23T01:00:00Z', workflowVersion: null, project: { name: 'paper-lane' }, access: { start: { who: 'nobody', why: 'refused' }, change: { who: 'nobody', why: 'read-only' } } },
  { name: 'with-devin', updatedAt: '2026-12-23T01:00:00Z', workflowVersion: VERSION, project: { name: 'paper-lane' }, access: { start: { who: 'nobody', why: 'devin-refused' }, change: everyone } },
  { name: 'older-server', updatedAt: '2026-12-22T01:00:00Z' },
];
const clientWith = (list = rows) => ({
  versionedSpecs: true, listSpecs: vi.fn(async () => list), saveSpec: vi.fn(),
  readSpec: vi.fn(async () => ({ spec: doc, version: 'file-mark-of-the-file', workflowVersion: VERSION })),
});

describe.skipIf(!linked)('saved workflows', () => {
  beforeEach(() => { vi.stubGlobal('fetch', vi.fn(() => { throw new Error('a component fetched'); })); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('lists each one with version, project and who may, and says unknown for what nobody told', async () => {
    render(<StratumBuilderPane client={clientWith()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Saved workflows (4)' }));
    const text = (name) => screen.getByTestId(`saved-workflow-${name}`).textContent;
    expect(text('good')).toContain('version 0123456789');
    expect(text('good')).toContain('project paper-lane');
    expect(text('good')).toContain('May start it: everyone in this workspace');
    expect(text('good')).toContain('May change it: everyone in this workspace');
    expect(text('broken')).toContain('version unknown');
    expect(text('broken')).toContain('May start it: nobody, the engine does not accept this workflow');
    expect(text('broken')).toContain('May change it: nobody, Compose cannot write');
    expect(text('with-devin')).toContain('May start it: nobody, it uses Devin, which is not started in a build here. Settings says why');
    expect(text('older-server')).toContain('project unknown');
    expect(text('older-server')).toContain('May start it: unknown');
  });

  it('opens one from the list, and the builder then names the version of the workflow, not the mark of the file', async () => {
    const client = clientWith();
    render(<StratumBuilderPane client={client} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Saved workflows (4)' }));
    fireEvent.click(screen.getByRole('button', { name: 'good' }));
    await waitFor(() => expect(screen.getByTestId('builder-status').textContent).toBe('Opened good'));
    expect(client.readSpec).toHaveBeenCalledWith('good', true);
    expect(screen.queryByTestId('saved-workflows')).toBeNull();
    expect(screen.getByTestId('builder-source').textContent).toBe('good · version 0123456789');
  });

  it('says so when none is saved', async () => {
    render(<StratumBuilderPane client={clientWith([])} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Saved workflows (0)' }));
    expect(screen.getByTestId('saved-workflows').textContent).toContain('No workflow is saved in this project yet.');
  });
});
