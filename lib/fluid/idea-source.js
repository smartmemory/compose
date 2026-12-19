import { readFileSync, lstatSync } from 'node:fs';
import { parseIdeabox } from '../ideabox.js';
import { assertIdeaboxReadable, IdeaboxUnreadable } from './ideabox-readable.js';
import { hashMarkdown } from './ideabox-manifest.js';

// Keep source headings separate from typed records. Include only heading text,
// section and location, never bodies, paths, discussion or the raw source.
export function inspectIdeaSource(markdown) {
  const rows = [];
  const counts = new Map();
  const parsed = parseIdeabox(markdown, {
    onDeclaration({ id, line, section, heading }) {
      const title = heading.replace(/^(?:#{1,6}|[-*])\s+IDEA-\d+\s*(?:[—–:-]+\s*)?/, '');
      const shared = title.match(/^(?:[+]\s*IDEA-\d+\s*)+/)?.[0] ?? '';
      const ids = [id, ...(shared.match(/IDEA-\d+/g) ?? [])];
      counts.set(id, (counts.get(id) ?? 0) + 1);
      const text = shared ? title.slice(shared.length).replace(/^[—–:-]+\s*/, '') : title;
      rows.push({ id, line, section, title: text, ids });
    },
  });
  if (!rows.length) return null;
  let blocked = false;
  try {
    assertIdeaboxReadable(parsed, 'ideabox');
  } catch (error) {
    if (!(error instanceof IdeaboxUnreadable)) throw error;
    blocked = true;
  }
  const repeated = [...counts.values()].filter(n => n > 1).length;
  for (const row of rows) row.repeated = counts.get(row.id) > 1;
  return {
    revision: hashMarkdown(markdown),
    blocked,
    distinct: counts.size,
    repeated,
    rows,
  };
}

// A shared provider's local projection can be stale or belong to a different
// machine. Even for a local provider, never merge a file into a populated view.
export function localIdeaSource(ctx, view) {
  if (ctx.provider.name() !== 'local' || view.ideas.length || view.killed.length) return null;
  const file = lstatSync(ctx.ideaboxPath, { throwIfNoEntry: false });
  if (!file) return null;
  if (!file.isFile()) throw Error('Check the configured Ideabox source file.');
  return inspectIdeaSource(readFileSync(ctx.ideaboxPath, 'utf8'));
}
