/**
 * A session with stored errors (COMP-ROOM-ACCEPTANCE A10 F1). The records are objects; the Sessions tab printed them
 * as they are and the whole detail panel fell over. It now counts them and says the reason.
 */
import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import ContextSessionsTable from '../../src/components/vision/ContextSessionsTable.jsx';
import MessageCard from '../../src/components/agent/MessageCard.jsx';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const stored = (extra = {}) => ({
  id: 's-1', source: 'claude', startedAt: '2026-12-24T01:00:00.000Z', endedAt: '2026-12-24T01:05:00.000Z', toolCount: 4,
  items: { a: { title: 'x', reads: 2, writes: 1, summaries: [{ summary: 'Fixed the export' }] }, b: { reads: 1, writes: 0 } },
  errors: [{ type: 'build_error', severity: 'error', tool: 'Bash', message: 'npm test failed with 2 errors', timestamp: '2026-12-24T01:02:00.000Z' }],
  featureCode: 'F-1', ...extra,
});
const serve = (sessions) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ sessions }), { status: 200 })));

describe('Sessions tab', () => {
  it('counts the stored errors and names the reason in the opened row', async () => {
    serve([stored()]);
    render(<ContextSessionsTable featureCode="F-1" />);
    expect((await screen.findByTitle('errors')).textContent).toBe('1e');
    fireEvent.click(screen.getByText('claude'));
    expect(screen.getByTestId('context-session-errors').textContent).toBe('Bash: npm test failed with 2 errors');
  });
  it('takes reads, writes, time and summary from what the session stored', async () => {
    serve([stored({ errors: [] })]);
    render(<ContextSessionsTable featureCode="F-1" />);
    expect((await screen.findByTitle('reads')).textContent).toBe('3r');
    expect(screen.getByTitle('writes').textContent).toBe('1w');
    expect(screen.getByText('5.0m')).toBeTruthy();
    fireEvent.click(screen.getByText('claude'));
    expect(screen.getByText('Fixed the export')).toBeTruthy();
  });
  it('says unknown for what nobody measured, not 0', async () => {
    serve([stored({ items: {}, errors: undefined, endedAt: null })]);
    render(<ContextSessionsTable featureCode="F-1" />);
    expect(await screen.findByText('files unknown')).toBeTruthy();
    expect(screen.getByText('errors unknown')).toBeTruthy();
    expect(screen.getByText('time unknown')).toBeTruthy();
  });
  it('an error without a message says that the reason is not recorded', async () => {
    serve([stored({ errors: [{ type: 'x' }] })]);
    render(<ContextSessionsTable featureCode="F-1" />);
    fireEvent.click(await screen.findByText('claude'));
    expect(screen.getByTestId('context-session-errors').textContent).toBe('The reason was not recorded.');
  });
});

describe('agent message', () => {
  it('prints the reason of an error record, not [object Object]', () => {
    const { container } = render(<MessageCard msg={{ type: 'result', subtype: 'error_during_execution', is_error: true, errors: [{ message: 'out of turns' }, 'plain'] }} />);
    expect(container.textContent).toContain('out of turns; plain');
  });
});
