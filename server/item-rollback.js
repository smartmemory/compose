/** Compensate an item edit only while its exact writes still stand. */
import { readFileSync, rmSync } from 'node:fs';
import { isUtf8 } from 'node:buffer';
import { resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { diffArrays } from 'diff';
import { realTarget, replaceFile, withReplacementReceipts } from '../lib/replace-file.js';

function bytes(path) {
  try { return readFileSync(path); }
  catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function receipt(path) {
  const before = bytes(path);
  const target = realTarget(path);
  const entry = {
    saved: before,
    changed: () => !isDeepStrictEqual(before, entry.saved),
    current: () => target === realTarget(path) && isDeepStrictEqual(bytes(path), entry.saved),
    check() {
      if (entry.current()) return;
      entry.conflict = true;
      throw new Error('The file changed during the edit.');
    },
    restoreBeside(latest) {
      if (!latest || !before || realTarget(path) !== target) return false;
      const merged = reverseEdit(before, entry.saved, latest);
      if (!merged) return false;
      replaceFile(path, merged.text, { check() {
        if (realTarget(path) !== target || !isDeepStrictEqual(bytes(path), latest)) throw new Error('The roadmap changed again.');
      } });
      if (merged.reworded) {
        throw Object.assign(new Error('The item was not saved. The roadmap was edited separately. Check its wording and try again.'),
          { code: 'RecordNotWritten' });
      }
      return true;
    },
    restore() {
      if (!entry.changed()) return;
      if (before === null) {
        entry.check();
        rmSync(target);
      } else replaceFile(path, before, { check: entry.check });
    },
  };
  return entry;
}

// Compare both sets of edits to the exact bytes we wrote. Table cells and
// headings can change independently. Never regenerate over a newer document.
function changes(base, next) {
  const diff = diffArrays(base, next, { timeout: 250, maxEditLength: 2048 });
  if (!diff) return null;
  const edits = [];
  let at = 0;
  for (const part of diff) {
    if (part.added || part.removed) {
      if (edits.at(-1)?.end !== at) edits.push({ start: at, end: at, insert: [] });
      if (part.added) edits.at(-1).insert.push(...part.value);
      else edits.at(-1).end += part.count;
    }
    if (!part.added) at += part.count;
  }
  return edits;
}

function reverseEdit(before, saved, latest) {
  if (![before, saved, latest].every(isUtf8)) return null;
  const cells = bytes => bytes.toString('utf8').split(/(?<=[|\n])/);
  const base = cells(saved);
  const undo = changes(base, cells(before));
  const other = changes(base, cells(latest));
  if (!undo || !other) return null;
  const ordered = [...undo, ...other].sort((a, b) => a.start - b.start || a.end - b.end);
  const result = [];
  let at = 0;
  for (const { start, end, insert } of ordered) {
    if (start < at) return null;
    result.push(base.slice(at, start).join(''), insert.join(''));
    at = end;
  }
  return { text: result.join('') + base.slice(at).join(''), reworded: other.some(edit => edit.end > edit.start) };
}

/** A later save of this item owns both its record and its roadmap row. */
export function keepItemWrites(recordPath, roadmapPath, checkSiblings) {
  const record = receipt(recordPath);
  const roadmap = receipt(roadmapPath);
  const receipts = new Map([[resolve(recordPath), record], [resolve(roadmapPath), roadmap]]);
  return {
    async write(work) {
      await withReplacementReceipts(receipts, work);
      record.check();
      if (roadmap.changed()) roadmap.check();
    },
    conflict: () => record.conflict || roadmap.conflict,
    async back() {
      if (!record.changed() && !roadmap.changed()) return true;
      if (!record.current()) return false;
      record.restore();
      if (!roadmap.changed()) return true;
      if (roadmap.current()) roadmap.restore();
      else {
        checkSiblings();
        return roadmap.restoreBeside(bytes(roadmapPath));
      }
      return true;
    },
  };
}

/** Do not replace an incomplete undo with the original, misleading refusal. */
export async function undoItemRecord(written) {
  if (!written) return;
  try {
    if (await written.undo() !== false) return;
  } catch (cause) {
    if (cause.code === 'RecordNotWritten') throw cause;
    console.warn('[vision] Could not restore the item record:', cause.message);
  }
  throw Object.assign(new Error('The item could not be saved and the change could not be fully undone. Check its record and roadmap before trying again.'),
    { code: 'ItemRollbackIncomplete' });
}
