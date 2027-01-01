import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import StratumBuilderPane from '../../src/components/cockpit/StratumBuilderPane.jsx';
import { freshDoc } from '../../src/components/cockpit/builderMemory.js';
import { linked, button, field, input, saved, paste } from './builder-pane-helpers.js';

describe.skipIf(!linked)('an Import refused because of unfinished JSON', () => {
  afterEach(cleanup);

  it('says in the dialog to finish the edit, not that the pasted file is bad', () => {
    render(<StratumBuilderPane memory={saved()} client={{ saveSpec: async () => ({ ok: true }) }} />);
    const dialog = paste(JSON.stringify(freshDoc()));
    input(field('field contracts'), '{');
    fireEvent.click(dialog.getByRole('button', { name: 'Import' }));
    expect(dialog.getByText(/Finish the current edit before importing a workflow\. Nothing was imported\./)).toBeTruthy();
    expect(dialog.queryByText(/not valid/)).toBeNull();
    expect(field('field contracts').value).toBe('{');
    expect(field('Pipeline name').value).toBe('project');
    input(field('field contracts'), '{}');
    fireEvent.click(dialog.getByRole('button', { name: 'Import' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(field('Pipeline name').value).toBe('');
    expect(button('Save').disabled).toBe(true);
  });
});
