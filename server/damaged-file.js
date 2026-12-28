/**
 * damaged-file.js — a saved file that is there but cannot be read is never written over.
 *
 * Small stores (graph places, chat history, finished sessions, dismissed notices) go on with an empty file,
 * but only after the damaged one was put aside under its own name, so a person can still repair it.
 */
import fs from 'node:fs';

export const isRecord = (value) => !!value && typeof value === 'object' && !Array.isArray(value);

/** Move `file` to a free name beside it. Throws when that is not possible: then the caller must not write. */
export function setAsideDamaged(file, reason, label) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  let kept = `${file}.damaged-${stamp}`;
  for (let n = 2; fs.existsSync(kept); n += 1) kept = `${file}.damaged-${stamp}-${n}`;
  fs.renameSync(file, kept);
  console.warn(`[${label}] WARNING ${file} could not be read (${reason}). It was kept as ${kept} and a new file was started.`);
  return kept;
}

/**
 * Read a JSON file. `{value, damaged}`: value is null when the file is missing, empty or damaged;
 * damaged holds the reason when there is content that cannot be used.
 */
export function readJsonFile(file, isGood = isRecord) {
  let raw;
  try { raw = fs.readFileSync(file, 'utf-8'); }
  catch (err) { return { value: null, damaged: err.code === 'ENOENT' ? null : err.message }; }
  if (!raw.trim()) return { value: null, damaged: null };
  try {
    const value = JSON.parse(raw);
    return isGood(value) ? { value, damaged: null } : { value: null, damaged: 'it does not hold what is expected' };
  } catch (err) { return { value: null, damaged: err.message }; }
}
