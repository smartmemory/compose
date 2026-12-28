/**
 * COMP-AUDIT-8: on an empty cockpit the "Create your first feature" CTA opens the
 * New Feature scaffold dialog (POST /api/features/scaffold), not the generic item dialog.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { setSensitiveToken } from '../../src/lib/compose-api.js';

beforeEach(() => {
  cleanup();
  // Day is the landing view since COMP-COCKPIT-RIBBON-TOP-1; the CTA lives on Project home, so open it by deep link.
  window.history.replaceState({}, '', '/?view=dashboard');
  global.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '' }));
});

describe('empty cockpit CTA (COMP-AUDIT-8)', () => {
  it('opens the New Feature scaffold dialog, not the generic item dialog', async () => {
    setSensitiveToken('test-only'); // a signed-in browser; one that is not is asked to pair first, below
    const { default: App } = await import('../../src/App.jsx');
    render(<App />);
    const cta = (await screen.findAllByText('Create your first feature'))[0];
    fireEvent.click(cta);
    await waitFor(() => expect(screen.getByText('New Feature')).toBeTruthy());
    expect(screen.getByPlaceholderText(/COMP-FOO-1/i)).toBeTruthy();
  }, 30000);

  it('a browser that is not signed in is asked to pair in the same dialog', async () => {
    setSensitiveToken('');
    const { default: App } = await import('../../src/App.jsx');
    render(<App />);
    fireEvent.click((await screen.findAllByText('Create your first feature'))[0]);
    await waitFor(() => expect(screen.getByText('New Feature')).toBeTruthy());
    expect(screen.getByRole('link', { name: /pair/i }).getAttribute('href')).toContain('/m/pair');
    expect(screen.queryByPlaceholderText(/COMP-FOO-1/i)).toBeNull();
  }, 30000); // the full App import alone can pass 5 s when the pre-push suite runs under load
});
