import React from 'react';
import { afterEach, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { BuildDocument, BuildMessage, documentHits, sameDocument } from '../../src/overview/BuildDocument.jsx';
import { buildNames } from '../../src/overview/WorkspaceBuilds.jsx';

afterEach(cleanup);

it('makes only a requested, quoted title searchable and preserves the complete message', () => {
  const titles = [];
  const text = 'Render "clip.mov" failed. See "Audio setup" or refer to “Export settings”.';
  const { container } = render(<BuildMessage text={text} inspect={title => titles.push(title)} />);
  expect(container.textContent).toBe(text);
  expect(screen.getAllByRole('button')).toHaveLength(2);
  expect(titles).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: 'Search Wiki for Export settings' }));
  expect(titles).toEqual(['Export settings']);
  fireEvent.click(screen.getByRole('button', { name: 'Search Wiki for Audio setup' }));
  expect(titles).toEqual(['Export settings', 'Audio setup']);
});

it('treats quoted errors, disabled Wiki, blank, multiline or overlong references as ordinary text', () => {
  const text = 'Unknown "field". See "  ". Read "long\nname". See "' + 'x'.repeat(257) + '".';
  const { container } = render(<><BuildMessage text={text} inspect={() => {}} />
    <BuildMessage text={'See "Audio setup".'} /></>);
  expect(screen.queryByRole('button')).toBeNull();
  expect(container.textContent).toBe(text + 'See "Audio setup".');
});

const hit = { doc_id: 'audio', title: 'Audio setup', path: 'docs/audio.md' };
const other = { ...hit, doc_id: 'legacy', path: 'archive/old.md' };
const group = (...items) => ({ items, total: items.length, next_cursor: null });
it('a title can open only one exact document in a complete reading', () => {
  const find = (...groups) => documentHits({ groups }, hit.title);
  expect(find(group(hit)).single).toBe(hit);
  expect(find(group(hit), group(other))).toEqual({ hits: [hit, other], more: false, single: null });
  expect(find(group({ ...hit, title: 'Audio setup tips' })).single).toBeNull();
  expect(find({ ...group(hit), total: 2 }).single).toBeNull();
  expect(find({ ...group(hit), next_cursor: 'next' }).single).toBeNull();
  expect(find()).toEqual({ hits: [], more: false, single: null });
  expect(() => find(group({ ...hit, doc_id: null }))).toThrow('Incomplete');
  expect(() => documentHits({}, hit.title)).toThrow('Incomplete');
});

it('does not substitute a changed note or a result from another project with the same title', () => {
  const same = (note, workspace = 'docs') => sameDocument({ workspace, note }, 'docs', hit);
  expect(same(hit)).toBe(true);
  expect(same(hit, 'archive')).toBe(false);
  expect(same({ ...hit, path: 'other.md' })).toBe(false);
  expect(same({ ...hit, title: 'New title' })).toBe(false);
  expect(same({ ...hit, doc_id: 'moved' })).toBe(false);
  expect(same(null)).toBe(false);
});

it('keeps a selection with its Compose project and Wiki workspace', () => {
  const selection = { workspaceId: 'studio', wiki: 'docs', title: hit.title };
  const shell = { workspaceId: 'studio', wikiWorkspace: 'docs' };
  const { rerender } = render(<BuildDocument workspaceId="different" shell={shell} selection={selection} />);
  expect(screen.getByRole('status').textContent).toContain('unavailable');
  rerender(<BuildDocument workspaceId="studio" shell={{ ...shell, wikiWorkspace: 'archive' }} selection={selection} />);
  expect(screen.getByRole('status').textContent).toContain('unavailable');
  rerender(<BuildDocument workspaceId="studio" shell={null} selection={selection} />);
  expect(screen.getByRole('status').textContent).toContain('unavailable');
  expect(screen.queryByRole('searchbox')).toBeNull();
});

it('labels the plan independently of a build and withholds stale or ambiguous states', () => {
  const row = { id: 'video:V1', code: 'V1', title: 'Video export', product: 'Studio', project: 'video', status: 'BLOCKED' };
  const label = (features, error) => buildNames({ features, error })('V1');
  expect(label([row])).toContain('Roadmap · Blocked');
  expect(label([row], 'offline')).not.toContain('Blocked');
  expect(label([{ ...row, ambiguous: true }])).not.toContain('Blocked');
  expect(label([row, { ...row, project: 'audio' }])).toBe('Multiple roadmap matches');
});
