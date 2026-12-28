/** F-15: a roadmap with a broken link stays on the page, says which link it is, and lets the person remove it. */
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { catalog } from '../../src/components/roadmap/reader/model.js';
import { BrokenLinks, BrokenRecords } from '../../src/components/roadmap/reader/BrokenLinks.jsx';
import { Scenario } from '../../src/components/roadmap/reader/ChangesForm.jsx';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const says = 'END depends on GONE-1, which is not in this roadmap. Remove this link, or add GONE-1.';
const row = { id: 'app:END', code: 'END', project: 'app', title: 'End', status: 'PLANNED', depends_on: ['app:GONE-1', 'app:GONE-2'], linkFaults: [says] };
const fine = { id: 'app:A', code: 'A', project: 'app', title: 'A', status: 'PLANNED', depends_on: [] };

it('names the broken link and opens its item; a sound roadmap shows nothing', () => {
  const go = vi.fn();
  const view = render(<BrokenLinks index={catalog([row, fine])} go={go} />);
  expect(screen.getByRole('status').textContent).toContain(says);
  fireEvent.click(screen.getByRole('button', { name: 'Open END' }));
  expect(go).toHaveBeenCalledWith(expect.objectContaining({ item: 'app:END' }));
  view.rerender(<BrokenLinks index={catalog([fine])} go={go} />);
  expect(screen.queryByRole('status')).toBeNull();
});

it('names a damaged record, says what to do and opens its item; a sound roadmap shows nothing (C6-D-1)', () => {
  const go = vi.fn();
  const fault = 'The name of "End" is stored in the wrong place. Open the item, change its title, description or status and save: that puts it right.';
  const view = render(<BrokenRecords index={catalog([{ ...row, recordFault: fault, invalidRecord: true }, fine])} go={go} />);
  expect(screen.getByRole('status').textContent).toContain(fault);
  expect(screen.getByRole('status').textContent).toContain('The rest of the roadmap is shown');
  fireEvent.click(screen.getByRole('button', { name: 'Open End' }));
  expect(go).toHaveBeenCalledWith(expect.objectContaining({ item: 'app:END' }));
  view.rerender(<BrokenRecords index={catalog([fine])} go={go} />);
  expect(screen.queryByRole('status')).toBeNull();
});

it('removes a link to an item that is not there', async () => {
  const sent = [];
  vi.stubGlobal('fetch', vi.fn(async (_, options) => {
    sent.push(JSON.parse(options.body));
    return new Response(JSON.stringify({ error: 'stop here' }), { status: 409, headers: { 'content-type': 'application/json' } });
  }));
  const features = [row, fine];
  render(<Scenario row={row} index={catalog(features)} data={{ features, workspace: 'demo', writableProjects: ['app'], revision: 'r1' }} go={() => {}} refresh={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: 'Remove app:GONE-1' }));
  fireEvent.change(screen.getByLabelText('Reason for change'), { target: { value: 'Tidy' } });
  fireEvent.click(screen.getByRole('button', { name: 'Preview change' }));
  await waitFor(() => expect(sent).toHaveLength(1));
  expect(sent[0].values.dependencyEdit).toEqual({ action: 'remove', project: 'app', code: 'GONE-1' });
});
