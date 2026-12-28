/** Recovery belongs to one interrupted note and one exact version of the list. */
import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, readFileSync, renameSync, statSync, unlinkSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { readDocument } from './key-files.js';
import { replaceFile } from './replace-file.js';

const digest = text => createHash('sha256').update(text).digest('hex');

// When a person removes a new row the list can have the very same bytes it
// had before the save. An atomic replacement still gives it a new identity.
function revision(path, text) {
  const { ino, dev, ctimeNs } = statSync(path, { bigint: true });
  return digest(`${dev}:${ino}:${ctimeNs}:${text}`);
}

/** Record intent before the first swap. Keep text and absolute paths out of the receipt. */
export function beginJournalSave(pending, { filename, entryContent, old, indexPath, index, overwrite }) {
  const marker = { filename, digest: digest(entryContent), priorRow: old && digest(old.raw),
    priorIndex: revision(indexPath, index.text), overwrite };
  replaceFile(pending, JSON.stringify(marker), { flush: true, mode: 0o600, create: true });
}

/** An unreadable receipt must neither direct a write nor prevent all future saves. */
function readMarker(pending) {
  const info = lstatSync(pending);
  if (info.isFile() && info.size <= 4096) {
    const text = readFileSync(pending, 'utf8');
    let saved;
    try { saved = JSON.parse(text); } catch { /* preserve the original below */ }
    if (typeof saved?.filename === 'string' && /^[a-f0-9]{64}$/.test(saved.digest)) return saved;
  }
  const kept = pending + '.invalid-' + randomUUID();
  renameSync(pending, kept);
  throw Object.assign(new Error(`A damaged journal recovery file was set aside as ${basename(kept)}. Check the last note and try again.`),
    { code: 'JOURNAL_RECOVERY' });
}

/** The receipt may identify a listed note, never supply a filesystem path. */
export function interruptedRow(pending, indexPath, index, existing) {
  const saved = readMarker(pending);
  const entry = existing.find(note => note.filename === saved.filename);
  if (!entry) return null;
  const row = index.parsed.rows.find(r => r.link_path?.replace(/^\.\//, '') === entry.filename);
  if (saved.priorIndex && revision(indexPath, index.text) !== saved.priorIndex) {
    // A changed list can mean a deliberate removal after the last swap.
    // Leave it alone but make the ambiguous case visible to the writer.
    if (!row && !saved.overwrite && listedLine(indexPath, index, entry.filename) === -1) {
      return { warning: `The note ${entry.filename} exists but is missing from ${basename(indexPath)}. The list changed during recovery. Check whether the link should be restored.` };
    }
    return null;
  }
  if (saved.overwrite && !saved.priorRow) return null;
  if (row ? saved.priorRow !== digest(row.raw) : index.text.includes(entry.filename)) return null;
  // A new note may have been edited between interruption and recovery.
  // With the original list still in place, list the note as it is now.
  if ((!saved.priorIndex || saved.overwrite) && digest(readDocument(entry.path)) !== saved.digest) return null;
  return { entry, row };
}

/** A cleanup failure must not mask the actual write error or describe a saved note as lost. */
export function finishJournalSave(pending) {
  try { unlinkSync(pending); }
  catch (err) {
    if (err.code !== 'ENOENT') console.warn(`[journal] Could not remove ${basename(pending)} after save: ${err.message}`);
  }
}

/** Match local link destinations, including escaped names, without treating bare text as a listing. */
function pointsToNote(dir, ref, path) {
  try {
    const name = decodeURIComponent(ref.split(/[?#]/, 1)[0]);
    return name && resolve(dir, name) === path;
  } catch { return false; } // An invalid escape in another link does not block a save.
}

const referenceId = value => value.trim().replace(/\s+/g, ' ').toLowerCase();

/** A hand-written list may use inline Markdown, a reference or an HTML anchor. Return the row the reader sees. */
export function listedLine(indexPath, index, filename) {
  const dir = dirname(indexPath);
  const path = resolve(dir, filename);
  const lines = index.text.split('\n');
  const definitions = new Map();
  for (const line of lines) {
    const def = /^ {0,3}\[([^\]]+)\]:\s*<?([^\s>]+)/.exec(line);
    if (!def) continue;
    const key = referenceId(def[1]);
    if (!definitions.has(key)) definitions.set(key, def[2]);
  }
  for (const [i, line] of lines.entries()) {
    if (/^ {0,3}\[[^\]]+\]:/.test(line)) continue;
    const matches = ref => pointsToNote(dir, ref, path);
    for (const [, ref] of line.matchAll(/\]\(\s*<?([^\s)>]+)/g)) if (matches(ref)) return i + 1;
    for (const [, , ref] of line.matchAll(/<a\b[^>]*?\shref\s*=\s*(["'])([^"']+)\1/gi)) if (matches(ref)) return i + 1;
    if (!definitions.size) continue;
    for (const [, label, id] of line.matchAll(/\[([^\]]+)\](?:\[([^\]]*)\])?(?!\()/g)) {
      const ref = definitions.get(referenceId(id || label));
      if (ref && matches(ref)) return i + 1;
    }
  }
  return -1;
}
