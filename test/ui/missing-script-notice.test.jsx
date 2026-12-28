import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { watchForMissingScripts } from '../../src/lib/missingScriptNotice.js';

const fail = () => window.dispatchEvent(new Event('vite:preloadError', { cancelable: true }));
let stop;
afterEach(() => { stop?.(); });

describe('a part of an open page that can no longer be loaded', () => {
  it('says what to do, once, and loads the page again only on request', () => {
    const reload = vi.fn();
    stop = watchForMissingScripts({ reload });
    expect(screen.queryByRole('alert')).toBeNull();
    fail();
    fail();
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByRole('alert').textContent).toContain('Compose may have been updated');
    expect(reload).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('stays away after "Not now"', () => {
    stop = watchForMissingScripts({ reload: vi.fn() });
    fail();
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    fail();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
