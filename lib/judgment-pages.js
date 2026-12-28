/** Publish derived pages. The local digest list is only a shortcut for
 * recognizing our last output. If it is absent, preserve any differing text. */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { replaceFile } from './replace-file.js';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const INDEX = '.compose/data/judgment-pages.json';

/** Protect all drafts before the first page is replaced or removed. */
export function publishJudgmentPages(cwd, files, stale) {
  const index = join(cwd, INDEX);
  const last = readIndex(index);
  const next = {};
  const recovered = [];
  const changes = [];
  for (const rel of [...Object.keys(files), ...stale]) {
    const path = join(cwd, rel);
    const current = bytesAt(path);
    const content = files[rel];
    if (content !== undefined) {
      next[rel] = digest(content);
      if (current?.equals(Buffer.from(content))) continue;
    }
    if (current && digest(current) !== last[rel]) recovered.push(keepDraft(cwd, rel, current));
    changes.push({ path, content, current });
  }
  for (const change of changes) publishPage(change);
  const data = JSON.stringify(next);
  if (data !== JSON.stringify(last)) {
    // The pages and recovery copies are already durable. Losing this shortcut
    // only means preserving extra copies on the next change.
    try {
      mkdirSync(dirname(index), { recursive: true });
      replaceFile(index, data, { mode: 0o600 });
    } catch (error) {
      console.warn(`[judgment] Pages saved. Could not update ${INDEX} (${error.code ?? 'write failed'}).`);
    }
  }
  return { files: Object.keys(files), recovered };
}

/** A missing index never authorizes overwriting a draft. */
function readIndex(path) {
  try { return JSON.parse(readFileSync(path, 'utf8')) ?? {}; }
  catch { return {}; }
}

function bytesAt(path) {
  try { return readFileSync(path); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

/** An interrupted save can reuse a verified copy. Never replace an edited backup. */
function keepDraft(cwd, rel, bytes) {
  const saved = `.compose/data/judgment-recovery/${digest(bytes)}/${rel}`;
  const path = join(cwd, saved);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  try { replaceFile(path, bytes, { create: true, mode: 0o600, flush: true }); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  if (!readFileSync(path).equals(bytes)) throw new Error(`Recovery copy differs. Preserve ${saved} and retry.`);
  console.warn(`[judgment] Saved the previous contents of ${rel} in ${saved}.`);
  return saved;
}

/** A later save must be inspected on the next pass, never replaced using the earlier check. */
function publishPage({ path, content, current }) {
  const check = () => {
    const now = bytesAt(path);
    if (current === null ? now !== null : now === null || !current.equals(now)) {
      throw new Error('A judgment page changed during regeneration. Review the edits and try again.');
    }
  };
  if (content !== undefined) {
    mkdirSync(dirname(path), { recursive: true });
    replaceFile(path, content, { check, create: !current });
  } else {
    check();
    unlinkSync(path);
  }
}
