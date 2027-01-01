/**
 * design-doc.js — writes the document of a completed design.
 */
import fs from 'node:fs';
import path from 'node:path';
import { readDocument } from '../lib/key-files.js';
import { replaceFile } from '../lib/replace-file.js';
import { relForDisplay, resolveFeaturesPath } from '../lib/project-paths.js';
import { readProjectFile } from './project-files.js';

export function featureDesignPath(root, featureCode) {
  return path.join(resolveFeaturesPath(root), featureCode, 'design.md');
}

const comparable = text => text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');

export function sameDesignText(saved, current) {
  return typeof saved === 'string' && typeof current === 'string' && !!saved.trim() && comparable(saved) === comparable(current);
}

/** Only use the project's file for the current design. A missing path can be inferred from matching text. */
export function savedDesignPath(root, session) {
  if (session?.scope !== 'feature' || session.status !== 'complete' || !session.document) return null;
  const file = featureDesignPath(root, session.featureCode);
  const name = relForDisplay(root, file);
  if (session.documentFile !== undefined && session.documentFile !== name) return null;
  return isCurrentDesign(root, name, session.document) ? name : null;
}

/** Whether the project's file holds exactly this design now. */
export function isCurrentDesign(root, name, document) {
  try { return sameDesignText(readProjectFile(root, name, true), document); }
  catch { return false; }
}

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
    replaceFile(kept, fs.readFileSync(file), { create: true, flush: true, mode: fs.statSync(file).mode & 0o777 });
  }
  replaceFile(file, text, { flush: true });
  return kept;
}
