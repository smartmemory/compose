/**
 * roadmap-entry-read.js — one roadmap entry's own text, read on the server (COMP-USABILITY-S5-FEATURE-PANEL).
 *
 * The Map's feature panel shows a feature's entry from the project's configured text roadmap (`paths.roadmap`), its
 * plan file (`<paths.features>/<id>/plan.md`) and the wave its units are in. Everything here is located by what the
 * server already knows: a feature id the records name (checked, then looked up in the parsed Map) or a line number the
 * server itself reported in its `not_parsed` list (COMP-USABILITY-S7 reuses that form). No path ever comes from the
 * browser. Guard style of `/api/units/:id/file` (server/unit-record-routes.js): the file must be a plain file (not a
 * symlink), resolve inside its own folder, not look like a sealed path, and the text is capped (lines and bytes).
 *
 * Entry boundaries (probed on the SmartMemory roadmap 2026-12-06: 953 h3, 89 h2 and 494 list-item feature lines):
 *   - a heading entry runs to the next heading of the same or a higher level;
 *   - a list-item entry (`1. **ID** ...`) is the item line plus its continuation lines, ending at a blank line, the next
 *     item at the same or a lower indent, or a heading;
 *   - any other line (a not-parsed paragraph) runs to the next blank line or heading.
 */
import { lstatSync, readFileSync, realpathSync, statSync, openSync, readSync, closeSync } from 'node:fs';
import { dirname, isAbsolute, join, sep } from 'node:path';

// 1. Caps (default by job-20-opus, not owner-set) ------------------------------------------------------------------------
/** Lines of an entry served before "entry continues in ROADMAP.md from line N" (the longest entry seen was 194 lines). */
export const ENTRY_LINE_CAP = 120;
/** Bytes of an entry served (whichever cap is hit first ends the text). */
export const ENTRY_BYTE_CAP = 64 * 1024;
/** Lines of a plan file served in the panel. */
export const PLAN_LINE_CAP = 400;
/** Bytes of a plan file read. */
export const PLAN_BYTE_CAP = 128 * 1024;
/** A roadmap file bigger than this is not read at all (the SmartMemory one is about 2 MB). */
export const ROADMAP_MAX_BYTES = 32 * 1024 * 1024;
/** Units of one feature whose brief is read for a wave line. */
export const WAVE_UNIT_CAP = 40;
/** The head of a brief read for its `wave:` line. */
export const BRIEF_HEAD_BYTES = 16 * 1024;

/** A feature id as the Map routes take it, with `..` refused (the Map's own id rule lets dots through). */
export const ENTRY_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/;

/** A refusal the route answers with its status: 400 bad input, 403 never served, 404 not found, 409 changed. */
export class EntryReadError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// 2. Path guards ------------------------------------------------------------------------------------------------------------
/**
 * Paths never served, whatever the configuration says (the sealed list in `claude/rules/files-and-docs.md`, by shape:
 * `~/.keys`, `secrets/`, `sm-deliver`, `/srv/wiki/sealed`, any `.env` file). Checked on the configured path and on its
 * real path.
 */
const SEALED_SEGMENT = [/^\.env$/i, /\.env$/i, /^\.keys$/i, /\.keys$/i, /^secrets?$/i, /^sm-deliver$/i];
export function looksSealed(path) {
  const p = String(path ?? '');
  if (/(^|\/)srv\/wiki\/sealed(\/|$)/.test(p)) return true;
  return p.split(/[\\/]+/).some((seg) => SEALED_SEGMENT.some((re) => re.test(seg)));
}

/** `{ok: true}` or `{ok: false, status, why}` for a feature id; a refused id is never used to build a path. */
export function checkEntryId(id) {
  if (typeof id !== 'string' || !ENTRY_ID_RE.test(id)) return { ok: false, status: 400, why: 'id must match [A-Za-z0-9][A-Za-z0-9._-]* (at most 120 characters)' };
  if (id.includes('..')) return { ok: false, status: 400, why: 'id must not contain ..' };
  if (looksSealed(id)) return { ok: false, status: 403, why: 'id not served here (sealed-looking)' };
  return { ok: true };
}

/**
 * The real path of `path` when it is a plain file (not a symlink, not sealed-looking) whose real path lies inside the
 * real path of `root`; else throws EntryReadError. `root` may itself be reached through symlinks (a scratch target that
 * links the docs repo): only the file itself must not be one.
 */
export function guardedFile(path, root) {
  if (looksSealed(path)) throw new EntryReadError(403, 'path not served here (sealed-looking)');
  let st;
  try { st = lstatSync(path); } catch (e) {
    if (e?.code === 'ENOENT') throw new EntryReadError(404, 'file not found');
    throw new EntryReadError(500, `file unreadable (${e?.code ?? e?.message})`);
  }
  if (st.isSymbolicLink()) throw new EntryReadError(403, 'file is a symlink; not served');
  if (!st.isFile()) throw new EntryReadError(403, 'not a plain file; not served');
  const real = realpathSync(path);
  let base;
  try { base = realpathSync(root); } catch { throw new EntryReadError(404, 'folder not found'); }
  if (!real.startsWith(base + sep)) throw new EntryReadError(403, 'file resolves outside its folder; not served');
  if (looksSealed(real)) throw new EntryReadError(403, 'path not served here (sealed-looking)');
  return real;
}

function readHead(path, cap) {
  const fd = openSync(path, 'r');
  try {
    const buf = Buffer.alloc(cap);
    const n = readSync(fd, buf, 0, cap, 0);
    return buf.subarray(0, n);
  } finally { closeSync(fd); }
}

// 3. Entry boundaries -------------------------------------------------------------------------------------------------------
const HEADING_RE = /^(#{1,6})\s/;
const ITEM_RE = /^(\s*)(?:[-*+]|\d+[.)])\s/;
const indentOf = (l) => /^\s*/.exec(l)[0].replace(/\t/g, '    ').length;

/** The 0-based end (exclusive) of the entry starting at 0-based index `start`. */
export function entryEnd(lines, start) {
  const first = lines[start] ?? '';
  if (/^\s*\|.*\|\s*$/.test(first)) return start + 1;
  const h = HEADING_RE.exec(first);
  if (h) {
    let i = start + 1;
    for (; i < lines.length; i++) { const m = HEADING_RE.exec(lines[i]); if (m && m[1].length <= h[1].length) break; }
    return i;
  }
  const item = ITEM_RE.exec(first);
  const ind = item ? indentOf(first) : null;
  let i = start + 1;
  for (; i < lines.length; i++) {
    const l = lines[i];
    if (!l.trim() || HEADING_RE.test(l)) break;
    if (item && ITEM_RE.test(l) && indentOf(l) <= ind) break;
  }
  return i;
}

/** `lines[start, end)` capped: `{text, shown, total, truncated, continues_from}` (1-based `continues_from`). */
export function capLines(lines, start, end, { lineCap = ENTRY_LINE_CAP, byteCap = ENTRY_BYTE_CAP } = {}) {
  const out = [];
  let bytes = 0;
  for (let i = start; i < end && out.length < lineCap; i++) {
    const b = Buffer.byteLength(lines[i], 'utf8') + 1;
    if (bytes + b > byteCap) break;
    out.push(lines[i]);
    bytes += b;
  }
  const truncated = start + out.length < end;
  return { text: out.join('\n'), shown: out.length, total: end - start, truncated, continues_from: truncated ? start + out.length + 1 : null };
}

// 4. The roadmap text, read once per file state -------------------------------------------------------------------------------
let memo = null; // { key, lines }
/** The roadmap's lines (cached by real path, mtime, size and inode). */
export function roadmapLines(real) {
  const st = statSync(real);
  if (st.size > ROADMAP_MAX_BYTES) throw new EntryReadError(413, `roadmap is ${st.size} bytes, over the ${ROADMAP_MAX_BYTES} read cap`);
  const key = `${real}:${st.mtimeMs}:${st.size}:${st.ino}`;
  if (memo?.key !== key) memo = { key, lines: readFileSync(real, 'utf8').split('\n') };
  return memo.lines;
}

/**
 * The entry at 1-based `line` of the roadmap: `{line, end_line, source, text, shown, total, truncated, continues_from}`.
 * `mustName` (an id) is checked against the first line: a line that no longer names it is a 409, never neighbouring text.
 */
export function entryAt(lines, line, { mustName = null, sourceRel = null, lineCap, byteCap } = {}) {
  if (!Number.isInteger(line) || line < 1 || line > lines.length) throw new EntryReadError(409, `line ${line} is past the end of the roadmap (${lines.length} lines); the roadmap changed`);
  const start = line - 1;
  if (mustName && !new RegExp(`(^|[^A-Za-z0-9_-])${mustName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^A-Za-z0-9_-]|$)`).test(lines[start])) {
    throw new EntryReadError(409, `line ${line} of the roadmap no longer names ${mustName}; the roadmap changed since the records were built`);
  }
  const end = entryEnd(lines, start);
  return { line, end_line: end, source: sourceRel ? `${sourceRel}:${line}` : null, ...capLines(lines, start, end, { lineCap, byteCap }) };
}

// 5. Per-feature extras: plan file and wave -------------------------------------------------------------------------------------
/** `{name, path, exists, text?, shown?, total?, truncated?}` for `<featuresDir>/<id>/plan.md` (text only when `withText`). */
export function planOf(featuresDir, id, { withText = false } = {}) {
  const chk = checkEntryId(id);
  if (!chk.ok) throw new EntryReadError(chk.status, chk.why);
  if (!featuresDir) return { name: 'plan.md', exists: false, why: 'no features folder configured' };
  const p = join(featuresDir, id, 'plan.md');
  let real;
  try { real = guardedFile(p, featuresDir); } catch (e) {
    if (e instanceof EntryReadError && e.status === 404) return { name: 'plan.md', exists: false };
    // a refused plan file (symlink, outside, sealed-looking) is named on the plan line; its text is never read
    if (e instanceof EntryReadError && !withText) return { name: 'plan.md', exists: false, why: `plan.md not served: ${e.message}` };
    throw e;
  }
  const out = { name: 'plan.md', exists: true };
  if (!withText) return out;
  return planText(readHead(real, PLAN_BYTE_CAP + 1));
}

// Keep the same text limits for a plan retrieved through a qualified record.
export function planText(buf) {
  const out = { name: 'plan.md', exists: true };
  if (buf.includes(0)) throw new EntryReadError(415, 'plan file is binary; not shown');
  const cut = buf.length > PLAN_BYTE_CAP;
  const lines = buf.subarray(0, PLAN_BYTE_CAP).toString('utf8').split('\n');
  const c = capLines(lines, 0, lines.length, { lineCap: PLAN_LINE_CAP, byteCap: PLAN_BYTE_CAP });
  return { ...out, ...c, truncated: c.truncated || cut };
}

/**
 * The waves naming a feature's units: `[{unit, wave, step}]`, from each unit's `brief.md` head (`wave: <ID>`) and the wave's
 * `wave.stratum.yaml`. Unit ids are checked (`checkUnit`, the unit route's rule); a folder or file that is a symlink or
 * resolves outside the units folder is skipped with a WARNING.
 */
export function wavesOf(unitsDir, unitIds, { checkUnit, waveOf, waveStepOf, parseYaml, warn = console.warn }) {
  if (!unitsDir) return [];
  const out = [];
  const docs = new Map();
  for (const u of [...new Set(unitIds)].slice(0, WAVE_UNIT_CAP)) {
    if (!checkUnit(u).ok) continue;
    let brief;
    try { brief = readHead(guardedFile(join(unitsDir, u, 'brief.md'), unitsDir), BRIEF_HEAD_BYTES).toString('utf8'); } catch (e) {
      if (!(e instanceof EntryReadError && e.status === 404)) warn(`WARNING feature panel: brief of ${u} not read (${e.message}); no wave line from it`);
      continue;
    }
    const wave = waveOf(brief);
    if (!wave) continue;
    if (!docs.has(wave)) {
      try { docs.set(wave, parseYaml(readFileSync(guardedFile(join(unitsDir, wave, 'wave.stratum.yaml'), unitsDir), 'utf8'))); } catch (e) {
        warn(`WARNING feature panel: wave file of ${wave} not read (${e.message}); step unknown`);
        docs.set(wave, null);
      }
    }
    const step = docs.get(wave) ? waveStepOf(docs.get(wave), u) : null;
    out.push({ unit: u, wave, step: step?.step ?? null });
  }
  return out;
}

/** An absolute path from a root and a configured value. */
export const absUnder = (root, p) => (isAbsolute(p) ? p : join(root, p));
/** The folder an entry's file is checked against: the configured file's own folder. */
export const ownFolder = (p) => dirname(p);
