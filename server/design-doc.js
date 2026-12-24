/**
 * design-doc.js — writes the document of a completed design.
 */
import fs from 'node:fs';
import path from 'node:path';
import { readDocument } from '../lib/key-files.js';

/** A name beside `file` that is not taken: design-earlier-1.md, design-earlier-2.md, … */
function freeName(file) {
  const { dir, name, ext } = path.parse(file);
  for (let n = 1; ; n += 1) {
    const candidate = path.join(dir, `${name}-earlier-${n}${ext}`);
    if (!fs.existsSync(candidate)) return candidate;
  }
}

/**
 * Write the document. A different text that is already there (an earlier design, or a person's own edits) is
 * copied to a free name beside it first, so it is never lost.
 * @returns {string|null} where the earlier text is now
 */
export function writeDesignDoc(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let kept = null;
  const before = fs.existsSync(file) ? readDocument(file) : '';
  if (before.trim() && before !== text) {
    kept = freeName(file);
    fs.copyFileSync(file, kept, fs.constants.COPYFILE_EXCL);
  }
  fs.writeFileSync(file, text, 'utf-8');
  return kept;
}
