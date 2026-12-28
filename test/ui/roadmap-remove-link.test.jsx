/** C6-D-10: the button beside a broken link in a plain project, and what it says when it could not be done. */
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { catalog } from '../../src/components/roadmap/reader/model.js';
import { BrokenLinks } from '../../src/components/roadmap/reader/BrokenLinks.jsx';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const row = {
  id: 'ED-5', title: 'End', status: 'PLANNED', depends_on: ['NOPE-9'],
  linkFaults: ['ED-5 depends on NOPE-9, which is not in this roadmap. Remove this link, or add NOPE-9.'],
  removableLinks: [{ kind: 'depends_on', to_code: 'NOPE-9' }],
};

it('removes the link it names and reads the roadmap again', async () => {
  const sent = [], refresh = vi.fn();
  let status = 409;
  vi.stubGlobal('fetch', vi.fn(async (url, options) => {
    sent.push([String(url), JSON.parse(options.body)]);
    return new Response(JSON.stringify(status === 200 ? { ok: true } : { error: 'It is gone already.' }), { status, headers: { 'content-type': 'application/json' } });
  }));
  render(<BrokenLinks index={catalog([row])} go={() => {}} workspace="plain" refresh={refresh} />);
  const button = () => screen.getByRole('button', { name: 'Remove the link from ED-5 to NOPE-9' });
  expect(button().textContent).toBe('Remove this link');
  fireEvent.click(button());
  expect((await screen.findByRole('alert')).textContent).toBe('It is gone already.');
  expect(refresh).not.toHaveBeenCalled();
  status = 200;
  fireEvent.click(button());
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  expect(sent[1][0]).toContain('/api/roadmap/links/remove');
  expect(sent[1][1]).toEqual({ code: 'ED-5', kind: 'depends_on', to_code: 'NOPE-9' });
});

it('an enrolled project has no such button: its links are changed in the plan change of the item', () => {
  render(<BrokenLinks index={catalog([{ ...row, removableLinks: undefined }])} go={() => {}} />);
  expect(screen.queryByRole('button', { name: /Remove/ })).toBeNull();
});
