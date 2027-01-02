// COMP-PREPUSH-NO-REDUNDANT-RUNS-1: which source files read a changed file without importing it, for bin/prepush-reach.js.
//
// Paths are put together in the code: join(HERE, 'fixtures', `${name}.json.gz`), import(`./adapters/${name}.js`). This reads the texts
// of a source file and follows each of them along the changed path. What is only known while the code runs is a hole: a path that has one
// reads everything in the folder before it that fits the rest. It is a guess by spelling, and it guesses towards more tests.
import { posix } from 'node:path';

const TOKEN = /\/\/[^\n]*|\/\*[^]*?\*\/|'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`|[A-Za-z_$][\w$]*(?:\??\.[A-Za-z_$][\w$]*)*|\s+|[^]/g;
const ENCODING = /^(?:utf-?8|base64|hex|latin1|ascii|r|w|a)$/i;
const HOLE = '\0';
const WIDE = 100; // a folder with more files than this has no single reader: what lists it is marked tree-wide
const COMPARES = /\.(?:startsWith|endsWith|includes)$/; // what is given to one of these is looked for in another text
const COMMON = 3; // a file name that more files than this share says nothing by itself

/**
 * Every path a source file puts together: a list of segments, where HOLE stands for what is only known while it runs. `compared`: it is
 * only held against another text.
 */
export function builtPaths(text) {
  const out = [], tokens = text.match(TOKEN) ?? [];
  let path = null, sep = null, computed = false, compared = false;
  const end = () => { if (path !== null) out.push({ segments: path.split('/').filter((s) => s !== '').map((s) => s.replace(/^\0+$/, HOLE)), computed, compared }); path = null; sep = null; };
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i], c = t[0];
    if (/^\s/.test(t) || t.startsWith('//') || t.startsWith('/*')) continue;
    const isText = t.length > 1 && (c === "'" || c === '"' || c === '`');
    if (isText || /^[A-Za-z_$]/.test(t)) {
      if (sep === ',' && next(tokens, i) === ':') { end(); continue; } // the next field of an object
      if (COMPARES.test(t) && next(tokens, i) === '(') { end(); compared = true; i = tokens.indexOf('(', i); continue; }
      if (t === 'import' && next(tokens, i) === '(') { end(); computed = true; i = tokens.indexOf('(', i); continue; }
      const piece = isText ? textOf(t) : HOLE, goesOn = path !== null && sep;
      if (path !== null && sep) path += (sep === ',' ? '/' : '') + piece;
      else if (isText) { end(); path = piece; } else { end(); if (next(tokens, i) === '+') path = HOLE; }
      sep = null;
      if (!isText && goesOn) i = afterCall(tokens, i);
    } else if ((c === ',' || c === '+') && path !== null && !sep) sep = c;
    else { end(); computed = compared = false; }
  }
  end();
  return out;
}
const textOf = (t) => t[0] === '`' ? t.slice(1, -1).replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}/g, HOLE) : t.slice(1, -1);
function next(tokens, i) { for (let at = i + 1; at < tokens.length; at++) if (/\S/.test(tokens[at])) return tokens[at]; return null; }
/** The last token of a call or index that follows a name: `name(a, b)` is one unknown piece. */
function afterCall(tokens, i) {
  for (let at = i + 1, depth = 0; at < tokens.length && at < i + 200; at++) {
    if (tokens[at] === '(' || tokens[at] === '[') depth++;
    else if (tokens[at] === ')' || tokens[at] === ']') { if (!depth) return at - 1; if (!--depth) return at; }
    else if (!depth) return at - 1;
  }
  return i;
}

const globs = new Map();
const glob = (piece) => { if (!globs.has(piece)) globs.set(piece, asGlob(piece)); return globs.get(piece); };
const asGlob = (piece) => new RegExp('^' + piece.split(HOLE).map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$');
const said = (piece) => piece.replaceAll(HOLE, '').replace(/\.[^.]*$/, '').length; // what a name with a hole says besides its ending
const fits = (piece, name) => piece === name || (piece.includes(HOLE) && piece !== HOLE && glob(piece).test(name));

/**
 * Follows a built path along `target` from segment `at` on. `name`: the file itself. `folder`: one it lies in, and no more is said.
 * `open`: a folder, and then a hole that the file fits. `depth`: how many segments of the target are that folder.
 */
function follow(segments, target, at) {
  const start = at, base = target.at(-1), last = segments.at(-1);
  for (let i = 0; i < segments.length && at < target.length; i++, at++) {
    const piece = segments[i];
    if (piece === HOLE) {
      if (last === HOLE || ENCODING.test(last)) return i ? { kind: 'open', depth: at } : null;
      return fits(last, base) ? { kind: 'open', depth: at, exact: last === base || said(last) > 3 } : null;
    }
    if (!fits(piece, target[at]) || (at < target.length - 1 && piece.includes(HOLE) && said(piece) < 4)) return i && ENCODING.test(piece) ? { kind: 'folder', depth: at } : null;
    if (at === target.length - 1) return piece.includes(HOLE) ? { kind: 'open', depth: at, exact: said(piece) > 3 } : { kind: 'name' };
  }
  return at > start ? { kind: 'folder', depth: at } : null;
}

/** Where a built path can start: at the top of the repository, or in the folder of the file that builds it. */
function starts(segments, from) {
  let ups = 0;
  while (segments[ups] === '.' || segments[ups] === '..') ups++;
  const rest = segments[0] === HOLE ? segments.slice(1) : segments;
  const places = ups ? [posix.normalize(posix.join(from, ...segments.slice(0, ups)))] : ['', from];
  return { rest: ups ? segments.slice(ups) : rest, places: [...new Set(places.filter((p) => !p.startsWith('..')).map((p) => p === '.' ? '' : p))] };
}

/** The built paths of the source file `f`, each from every place it can start, with the words that rule out most targets at once. */
export function pathsFrom(f, paths) {
  const from = posix.dirname(f) === '.' ? '' : posix.dirname(f), rows = [], words = new Set();
  let open = false; // a path that begins with a hole can lead anywhere
  for (const { segments, computed, compared } of paths) {
    if (compared && !/^tests?\//.test(f)) continue;
    const { rest, places } = starts(segments, from);
    if (!rest.length) continue;
    if (rest[0].includes(HOLE)) open = true;
    for (const word of rest) words.add(word);
    for (const place of places) rows.push({ rest, computed, place: place && place + '/', at: place ? place.split('/').length : 0, first: rest[0].includes(HOLE) ? null : rest[0] });
  }
  return { rows, words, open };
}

/** What counts the tracked files of every folder and of every file name. */
export function counted(files) {
  const folders = new Map(), names = new Map(), add = (map, key) => map.set(key, (map.get(key) ?? 0) + 1);
  for (const f of files) { add(names, posix.basename(f)); for (let d = posix.dirname(f); d !== '.'; d = posix.dirname(d)) add(folders, d); }
  for (const f of files) if (!f.includes('/')) names.set(f, COMMON + 1); // package.json of a made-up project, not of ours
  return { folders, names };
}

/**
 * How a source file with these paths (pathsFrom) can read `target`: { why, owner, alone }, or null. `owner`: it names the folder the
 * file lies in, or the file itself. `alone`: only the file's name agrees, and the folder is not known. Then it counts when there is no owner.
 * Product code that compares a text reads nothing. A test does so to pick its files from a list.
 */
export function reads({ rows, words, open }, target, counts, { code = false } = {}) {
  const parts = target.split('/'), base = parts.at(-1);
  if (!open && !parts.some((part) => words.has(part))) return null;
  const common = (counts.names.get(base) ?? 0) > COMMON;
  const narrow = (depth) => depth > 0 && (counts.folders.get(parts.slice(0, depth).join('/')) ?? 0) <= WIDE;
  const folder = (depth) => parts.slice(0, depth).join('/') + '/', says = (why, depth) => ({ why, owner: depth >= parts.length - 1 });
  let alone = null;
  for (const { rest, computed, place, at, first } of rows) {
    if (place && !target.startsWith(place)) continue;
    const found = first === null || first === parts[at] ? follow(rest, parts, at) : null;
    if (found?.kind === 'name' && !code) return says('names ' + target, parts.length);
    if (found?.kind === 'open' && (narrow(found.depth) || (found.depth && computed) || (found.exact && !common))) return says('reads a file of ' + folder(found.depth), found.depth);
    if (found?.kind === 'folder' && narrow(found.depth) && (!code || computed)) return says('reads ' + folder(found.depth), found.depth);
    if (code || !words.has(base)) continue;
    const last = rest.lastIndexOf(base); // from a folder that has a name of its own
    if (last > 0 && rest[last - 1] === parts.at(-2)) return says('names ' + target, parts.length);
    if (last >= 0 && !common) alone = { why: 'names ' + target, alone: true };
  }
  return alone;
}
