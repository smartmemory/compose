import React, { useState } from 'react';
import { afterEach, it, expect, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ReleaseLookup, ReleaseReading } from '../../src/overview/ReleaseLookup.jsx';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('only shows the record for the original workspace', () => {
  render(<ReleaseLookup origin="orders" workspaceId="support" roadmap={{ features: [] }} />);
  expect(screen.getByRole('alert').textContent).toContain('Project changed');
  expect(screen.queryByRole('combobox')).toBeNull();
});

it('counts statuses beyond the fold and explains a stale roadmap independently of receipt coverage', () => {
  const roadmap = { status: 'ready', project: 'Orders', error: 'unavailable',
    features: Array.from({ length: 11 }, (_, i) => ({
      id: 'ORDER-' + i, title: 'Change ' + i, status: i < 8 ? 'IN_PROGRESS' : 'PLANNED', versionTags: ['v3.1'],
    })) };
  const { rerender } = render(<ReleaseReading roadmap={roadmap} packages={null} />);
  expect(screen.getByText(/Package records unavailable/)).toBeTruthy();
  expect(screen.getByText('Orders', { selector: 'bdi' })).toBeTruthy();
  expect(screen.getByText(/Showing the last reading/)).toBeTruthy();
  expect(screen.getByText(/8 in progress · 3 not started/)).toBeTruthy();
  expect(screen.getAllByRole('listitem')).toHaveLength(6);
  fireEvent.click(screen.getByRole('button', { name: 'Show all 11 changes' }));
  expect(screen.getAllByRole('listitem')).toHaveLength(11);
  fireEvent.click(screen.getByRole('button', { name: 'Show fewer' }));
  fireEvent.change(screen.getByRole('combobox'), { target: { value: '3.1.x' } });
  rerender(<ReleaseReading roadmap={roadmap} packages={[{ name: 'server', more: 7, versions: [] }]} />);
  expect(screen.getByText(/7 older records are outside/)).toBeTruthy();
  expect(screen.getAllByRole('listitem')).toHaveLength(6);
});

it('keeps partial proof, same-number packages and an older active build distinct', () => {
  const steps = [{ step: 'installed', state: 'recorded', entries: [{ basis: 'evidence', about: 'commit' }] },
    { step: 'served', state: 'claimed', entries: [{ basis: 'claim' }] },
    { step: 'deployed', state: 'only_here', entries: [{ basis: 'evidence', about: 'package' }] }];
  const versions = ['a', 'b', 'c', 'd', 'e'].map(id => ({ id, version: '1.2.3', fingerprint: id, steps }));
  render(<ReleaseReading roadmap={{ status: 'ready' }} packages={[{ name: 'client', inUse: 'e', more: 0, versions }]} />);
  expect(screen.getByText('In use').closest('summary').textContent).toContain('package e');
  expect(screen.getAllByText('Recorded · Commit only')).toHaveLength(4);
  expect(screen.getAllByText('Only on this computer')).toHaveLength(4);
  expect(screen.getAllByText('Claimed, no receipt')).toHaveLength(4);
  fireEvent.click(screen.getByRole('button', { name: 'Show all 5 records' }));
  expect(screen.getAllByText('Recorded · Commit only')).toHaveLength(5);
});

it('limits counts and empty results to the available roadmap records', () => {
  const roadmap = { status: 'ready', project: 'Orders', skipped: [{ id: 'OPEN', reason: 'Missing or invalid feature record' }],
    features: [{ id: 'CLOSED', title: 'First delivery', status: 'COMPLETE', versionTags: ['v2.1'] }] };
  const { rerender } = render(<ReleaseReading roadmap={roadmap} packages={[]} />);
  expect(screen.getByRole('alert').textContent).toContain('1 roadmap entry');
  expect(screen.getByRole('article').textContent).toContain('1 complete · 1 visible');
  expect(screen.queryByText('1 of 1 complete')).toBeNull();
  rerender(<ReleaseReading roadmap={{ ...roadmap, features: [] }} packages={[]} />);
  expect(screen.getByText(/No matching versions in the records we could read/)).toBeTruthy();
  expect(screen.queryByText(/No matching version tags/)).toBeNull();
  rerender(<ReleaseReading roadmap={{ ...roadmap, skipped: [] }} packages={[]} />);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByText('1 of 1 complete')).toBeTruthy();
});

it('opens again on the version chosen before, and on all versions in another project', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })));
  const roadmap = { status: 'ready', features: [{ id: 'A', title: 'First', status: 'COMPLETE', versionTags: ['v2.1'] },
    { id: 'B', title: 'Second', status: 'PLANNED', versionTags: ['v2.2'] }] };
  function Monitor() {
    const [open, setOpen] = useState(true);
    const [project, setProject] = useState('orders');
    const [releaseVersion, keepRelease] = useState(null);
    return <>
      <button onClick={() => setOpen(!open)}>Releases</button><button onClick={() => setProject('support')}>Other project</button>
      {open && <ReleaseLookup key={project} {...{ roadmap, releaseVersion, keepRelease }} workspaceId={project} origin={project} />}
    </>;
  }
  render(<Monitor />);
  fireEvent.change(screen.getByLabelText('Version'), { target: { value: '2.2.x' } });
  fireEvent.click(screen.getByText('Releases'));
  expect(screen.queryByLabelText('Version')).toBeNull();
  fireEvent.click(screen.getByText('Releases'));
  expect(screen.getByLabelText('Version').value).toBe('2.2.x');
  expect(screen.queryByText('First')).toBeNull();
  fireEvent.click(screen.getByText('Other project'));
  expect(screen.getByLabelText('Version').value).toBe('');
});
