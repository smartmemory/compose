/**
 * roadmap-safe-write.js — the one write guard of the roadmap records producers (COMP-ROADMAP-RECORDS-LOADER-1 fix r1).
 *
 * A records file is generated output. Before a producer (the live loader, the test-slice CLI) stages or renames it, the
 * destination is checked against every input the build reads: the same file under any spelling (relative, `..`, a
 * symlink, other letter case on a case-insensitive disk, a hard link) or a place inside an input folder is refused, and
 * an existing destination that is not this producer's own earlier output is refused (a hand-supplied records file, or a
 * text file, is never overwritten). A refusal throws RecordsWriteRefused and writes nothing.
 */
import { existsSync, realpathSync, statSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';

export class RecordsWriteRefused extends Error {}

// 1. Path identity ------------------------------------------------------------------------------------------------------
/** The canonical path of `p` (existing or not): realpath of the nearest existing ancestor plus the rest, with the
 *  on-disk letter case (realpath.native) so `roadmap.md` and `ROADMAP.md` meet on a case-insensitive disk. */
export function canonicalPath(p) {
  let cur = resolve(p);
  const rest = [];
  while (!existsSync(cur)) {
    const up = dirname(cur);
    if (up === cur) break;
    rest.unshift(basename(cur));
    cur = up;
  }
  let base;
  try { base = realpathSync.native(cur); } catch { base = cur; }
  return rest.length ? join(base, ...rest) : base;
}

function fileId(p) {
  try { const s = statSync(p); return `${s.dev}:${s.ino}`; } catch { return null; }
}

const inside = (child, dir) => child === dir || child.startsWith(dir.endsWith(sep) ? dir : dir + sep);

// 2. The check ----------------------------------------------------------------------------------------------------------
/**
 * Throw RecordsWriteRefused unless `dest` is a safe place for generated records.
 * `inputs`: files the build reads (each refused as a destination under any spelling, symlink or hard link included).
 * `inputDirs`: folders the build reads (a destination inside one is refused).
 * `isOwnOutput(text)`: true when an existing destination is this producer's earlier output (else it is never replaced).
 */
export function assertSafeRecordsDest(dest, { inputs = [], inputDirs = [], isOwnOutput, label = 'roadmap records' } = {}) {
  const d = canonicalPath(dest);
  const dId = fileId(dest);
  for (const inp of inputs.filter(Boolean)) {
    const c = canonicalPath(inp);
    const same = c === d || (dId !== null && dId === fileId(inp));
    if (same) throw new RecordsWriteRefused(`${label}: refused to write ${dest}: it is the input ${inp} (${d}); set roadmap.records to a separate file`);
  }
  for (const dir of inputDirs.filter(Boolean)) {
    const c = canonicalPath(dir);
    if (inside(d, c) || inside(d.toLowerCase(), c.toLowerCase())) throw new RecordsWriteRefused(`${label}: refused to write ${dest}: it is inside the input folder ${dir}`);
  }
  if (existsSync(dest)) {
    let st;
    try { st = statSync(dest); } catch (e) { throw new RecordsWriteRefused(`${label}: refused to write ${dest}: ${e.message}`); }
    if (!st.isFile()) throw new RecordsWriteRefused(`${label}: refused to write ${dest}: it is not a regular file`);
    let text = '';
    try { text = readFileSync(dest, 'utf8'); } catch (e) { throw new RecordsWriteRefused(`${label}: refused to write ${dest}: unreadable (${e.message})`); }
    if (isOwnOutput && !isOwnOutput(text)) throw new RecordsWriteRefused(`${label}: refused to write ${dest}: the file there is not generated roadmap records; move it or set roadmap.records to a separate file`);
  }
  return d;
}
