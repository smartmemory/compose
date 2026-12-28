import { lstatSync } from 'node:fs';
import { parseIdeabox } from '../ideabox.js';
import { assertIdeaboxReadable, IdeaboxUnreadable } from './ideabox-readable.js';
import { hashMarkdown } from './ideabox-manifest.js';
import { readDocument } from '../key-files.js';

// A free-form status may contain private notes. Only expose known tokens.
const tokens = new Set([
  'NEW', 'DISCUSSING', 'PROMOTED', 'KILLED', 'ADOPTED', 'PARKED', 'SHIPPED',
  'IN_PROGRESS', 'DONE', 'PARTIAL', 'RESOLVED', 'RECONCILED', 'HOLD',
]);

// Read only explicit destinations. Keep mentions elsewhere in prose and
// Maps to fields out of promotion evidence. A missing first code stays unclear.
function targets(row, text, typed = false) {
  const claims = typed ? [text] : text.split(/→|->/).slice(1);
  if (!claims.length) row.unclear = true;
  for (const claim of claims) {
    for (const part of claim.split(/\s+\+\s+/)) {
      const code = /^(?:\[|`)?((?:[A-Za-z][\w.-]*:)?[A-Z][A-Z0-9]*(?:-[A-Za-z0-9]+(?:\.\d+)*)+)(?=$|[\s,;)\]`])/.exec(part.trim())?.[1];
      if (!code) row.unclear = true;
      else (row.targets ??= []).push(code);
    }
  }
}

// Never send bodies, paths, discussion or raw status prose to the review client.
// Use the parser's unfenced events so examples cannot assign an idea's status.
export function inspectIdeaSource(markdown) {
  const rows = [];
  const counts = new Map();
  let current;
  const parsed = parseIdeabox(markdown, {
    onSourceLine(line) {
      if (/^#{1,6}\s/.test(line)) current = null;
      if (!current || !line.trim() || /^---\s*$/.test(line)) return;
      if (/^\*\*[^*]+:\*\*/.test(line)) current.hasFields = true;
      const status = /^\*\*Status:\*\*\s*([^|]+)/.exec(line)?.[1].trim();
      const promoted = /^\*\*Promoted to:\*\*\s*(.*)/.exec(line)?.[1];
      if (status) {
        const token = /^[A-Z][A-Z_]*\b/.exec(status)?.[0] ?? 'OTHER';
        current.status = current.status ? 'MULTIPLE' : tokens.has(token) ? token : 'OTHER';
        if (token === 'PROMOTED') targets(current, status);
      }
      if (promoted) targets(current, promoted, true);
    },
    onDeclaration({ id, line, section, heading }) {
      const title = heading.replace(/^(?:#{1,6}|[-*])\s+IDEA-\d+\s*(?:[—–:-]+\s*)?/, '');
      const shared = title.match(/^(?:[+]\s*IDEA-\d+\s*)+/)?.[0] ?? '';
      const ids = [id, ...(shared.match(/IDEA-\d+/g) ?? [])];
      counts.set(id, (counts.get(id) ?? 0) + 1);
      const text = shared ? title.slice(shared.length).replace(/^[—–:-]+\s*/, '') : title;
      current = { id, line, section, title: text, ids };
      rows.push(current);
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
  for (const row of rows) {
    row.repeated = counts.get(row.id) > 1;
    if (!row.hasFields && row.section === 'Promoted Ideas' && /→|->/.test(row.title)) {
      row.receipt = true;
      targets(row, row.title);
    }
    delete row.hasFields;
  }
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
  return inspectIdeaSource(readDocument(ctx.ideaboxPath));
}
