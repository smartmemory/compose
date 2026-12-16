/**
 * file-scope.js (COMP-INITIATIVE-PATHS, plan shape 1): which files a brief says it writes, and when two lists overlap.
 *
 * The rules are the ops wave planner's, so both sides give the same answer: the list sits under a heading that reads
 * exactly "## Files", one path per bullet (first backticked token, else first word). Overlap is conservative: a false
 * overlap waits, a missed one diverges.
 */

// ---- 1. Constants ---------------------------------------------------------------------------------------------------
const GLOB_CHARS = /[*?[]/;
const CHANGELOG = 'CHANGELOG.md';

// ---- 2. The "## Files" list -----------------------------------------------------------------------------------------
/** The listed paths, in order, leading dots and slashes dropped. [] when there is no such heading or no bullet. */
export function briefFiles(text) {
  const files = [];
  let inside = false;
  for (const line of String(text).split(/\r\n|\r|\n/)) {
    if (/^#{1,6}\s/.test(line)) { inside = /^##\s+Files\s*$/.test(line); continue; }
    const m = inside ? /^\s*[-*]\s+(?:`([^`]+)`|(\S+))/.exec(line) : null;
    if (m) files.push((m[1] || m[2]).trim().replace(/^[./]+/, ''));
  }
  return files;
}

// ---- 3. Shell patterns ----------------------------------------------------------------------------------------------
const escapeRe = (c) => c.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&');

/** A shell pattern as a RegExp. `*` and `?` cross `/`; an unclosed `[` is a plain character. */
export function globToRegExp(glob) {
  let out = '';
  for (let i = 0; i < glob.length; i += 1) {
    const c = glob[i];
    if (c === '*') { out += '[\\s\\S]*'; continue; }
    if (c === '?') { out += '[\\s\\S]'; continue; }
    if (c !== '[') { out += escapeRe(c); continue; }
    let j = i + 1;
    if (glob[j] === '!') j += 1;
    if (glob[j] === ']') j += 1;
    while (j < glob.length && glob[j] !== ']') j += 1;
    if (j >= glob.length) { out += '\\['; continue; }
    const set = glob.slice(i + 1, j);
    const negated = set[0] === '!';
    out += '[' + (negated ? '^' : '') + (negated ? set.slice(1) : set).replace(/[\\\]^[]/g, '\\$&') + ']';
    i = j;
  }
  return new RegExp('^' + out + '$');
}

function globMatches(path, glob) {
  try { return globToRegExp(glob).test(path); } catch { return true; } // an unreadable pattern counts as a match, so it waits
}

// ---- 4. Overlap -----------------------------------------------------------------------------------------------------
const trimEnd = (p) => p.replace(/\/+$/, '');

function fixedPart(pattern) {
  const at = pattern.search(GLOB_CHARS);
  return at < 0 ? { fixed: pattern, glob: false } : { fixed: pattern.slice(0, at), glob: true };
}

function samePathOrAbove(a, b) {
  const [x, y] = [trimEnd(a), trimEnd(b)];
  return x === y || y.startsWith(x + '/') || x.startsWith(y + '/');
}

/** Do two listed paths touch the same file? Literal paths, folders and patterns in any mix. */
export function patternsOverlap(a, b) {
  const [fa, fb] = [fixedPart(a), fixedPart(b)];
  if (!fa.glob && !fb.glob) return samePathOrAbove(a, b);
  if (fa.glob && fb.glob) return fa.fixed.startsWith(fb.fixed) || fb.fixed.startsWith(fa.fixed);
  const [literal, glob, fixed] = fb.glob ? [a, b, fb.fixed] : [b, a, fa.fixed];
  const base = trimEnd(literal);
  return globMatches(literal, glob) || fixed.startsWith(base + '/') || trimEnd(fixed) === base;
}

const isChangelog = (p) => !fixedPart(p).glob && trimEnd(p).split('/').pop() === CHANGELOG;

/** Every overlapping pair [pathInA, pathInB]. Two literal CHANGELOG.md paths never overlap each other. */
export function overlaps(filesA, filesB) {
  const out = [];
  for (const a of filesA) {
    for (const b of filesB) if (patternsOverlap(a, b) && !(isChangelog(a) && isChangelog(b))) out.push([a, b]);
  }
  return out;
}
