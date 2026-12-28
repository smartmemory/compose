/** A02-N9: two projects with one name are told apart by the words on the page, not only by the tooltip. */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import ProjectSwitchPopover from '../../src/components/ProjectSwitchPopover.jsx';

const project = (name, label, root) => ({ name, label, root, hasStore: true, lanes: [], modules: [], errors: [] });
const answer = (projects) => vi.stubGlobal('fetch', vi.fn(async (url) => ({
  ok: true, status: 200, json: async () => (String(url).includes('/api/projects') ? { configured: true, projects, unassigned: [], errors: [] } : { roots: {} }),
})));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('projects with the same name', () => {
  it('each says the folder it is in, on the button and in the list; a project with its own name does not', async () => {
    answer([project('a', 'shop', '/home/me/work/shop'), project('b', 'shop', '/home/me/private/shop'), project('c', 'bakery', '/home/me/work/bakery')]);
    render(<ProjectSwitchPopover brand={false} projectName="shop" projectRoot="/home/me/private/shop" onSwitch={vi.fn()} />);
    expect(await screen.findByText('shop in private')).toBeTruthy();
    await act(async () => {});
    fireEvent.click(screen.getByTestId('project-btn'));
    expect(screen.getByTestId('project-tree-open-a').textContent).toContain('shop in work');
    expect(screen.getByTestId('project-tree-open-b').textContent).toContain('shop in private');
    expect(screen.getByTestId('project-tree-open-c').textContent).not.toContain(' in ');
  });
});
