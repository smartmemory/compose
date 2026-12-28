/**
 * The Errors tab of a feature (COMP-ROOM-ACCEPTANCE A10 F6). It listened only to the live events of this window and said
 * "No errors for this feature." with a green check while the Sessions tab showed a stored error of the same feature.
 */
import React from 'react';
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';

vi.mock('../../src/contexts/WorkspaceContext.jsx', () => ({ useWorkspace: () => ({ workspace: { id: 'w' } }) }));
let _state;
vi.mock('../../src/components/vision/useVisionStore.js', () => ({
  useVisionStore: (selector) => (typeof selector === 'function' ? selector(_state) : _state),
}));
vi.mock('../../src/components/vision/ItemDetailPanel.jsx', () => ({ default: () => <div /> }));

import ContextItemDetail from '../../src/components/cockpit/ContextItemDetail.jsx';
import EventTimeline from '../../src/components/vision/EventTimeline.jsx';

const STORED = { type: 'build_error', severity: 'error', tool: 'Bash', message: 'npm test failed with 2 errors', timestamp: '2026-12-24T01:02:00.000Z' };
const session = (errors) => ({ id: 's-1', featureCode: 'F-1', startedAt: '2026-12-24T01:00:00.000Z', endedAt: '2026-12-24T01:05:00.000Z', errors });
const serve = (status, body) => vi.stubGlobal('fetch', vi.fn(async (url) => new Response(
  JSON.stringify(String(url).includes('/session/history') ? body : { enabled: false }), { status: String(url).includes('/session/history') ? status : 200 })));

beforeEach(() => {
  _state = { items: [{ id: 'a', featureCode: 'F-1' }], connections: [], gates: [], activeBuild: null, sessions: [], agentErrors: [], featureTimeline: [], setFeatureTimeline: vi.fn() };
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const open = async () => {
  render(<ContextItemDetail itemId="a" onSelect={() => {}} onClose={() => {}} />);
  fireEvent.click(screen.getByRole('tab', { name: /Errors/ }));
};
const NONE = /No errors for this feature/;

describe('Errors tab', () => {
  it('shows an error stored with a session of the feature, and counts it on the tab', async () => {
    serve(200, { sessions: [session([STORED])] });
    await open();
    expect(await screen.findByText('npm test failed with 2 errors')).toBeTruthy();
    expect(screen.queryByText(NONE)).toBeNull();
    expect(screen.getByRole('tab', { name: /Errors/ }).textContent).toContain('1');
  });
  it('counts the stored errors on the tab before it was ever opened, and reads again when it is', async () => {
    serve(200, { sessions: [session([STORED])] });
    render(<ContextItemDetail itemId="a" onSelect={() => {}} onClose={() => {}} />);
    const tab = () => screen.getByRole('tab', { name: /Errors/ });
    await waitFor(() => expect(tab().textContent).toContain('1'));
    serve(200, { sessions: [session([STORED, { ...STORED, message: 'lint failed', timestamp: '2026-12-24T01:04:00.000Z' }])] });
    fireEvent.click(tab());
    await waitFor(() => expect(tab().textContent).toContain('2'));
  });
  it('the same error, live and stored, is one entry', async () => {
    _state.agentErrors = [{ ...STORED, items: [{ id: 'a' }], timestamp: '2026-12-24T01:02:00.400Z' }];
    serve(200, { sessions: [session([STORED])] });
    await open();
    await waitFor(() => expect(screen.getByText('Errors (1)')).toBeTruthy());
    expect(screen.getAllByText('npm test failed with 2 errors')).toHaveLength(1);
  });
  it('says there are none only when the sessions were read', async () => {
    serve(200, { sessions: [session([])] });
    await open();
    expect(await screen.findByText(NONE)).toBeTruthy();
  });
  it('a failed read is said, never shown as no errors', async () => {
    serve(500, { error: 'the saved sessions of this project cannot be read' });
    await open();
    const said = (await screen.findByRole('alert')).textContent;
    expect(said).toContain('Could not read the errors of earlier');
    expect(said).not.toContain('cannot be read'); // the server's own text goes to the console
    expect(screen.getByRole('tab', { name: /Errors/ }).textContent).toContain('?');
    expect(screen.queryByText(NONE)).toBeNull();
  });
});

it('the event timeline says that earlier sessions could not be read', async () => {
  serve(500, { error: 'the saved sessions of this project cannot be read' });
  render(<EventTimeline featureCode="F-1" itemId="a" />);
  expect((await screen.findByRole('alert')).textContent).toContain('Earlier sessions are missing here');
});
