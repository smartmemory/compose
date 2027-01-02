// COMP-PREPUSH-TOUCHED-TESTS-1, COMP-PREPUSH-NO-REDUNDANT-RUNS-1: which test files a changed file reaches, for bin/prepush-select.js.
// What the code builds its paths from is read in bin/prepush-folders.js.
import { posix } from 'node:path';
import { builtPaths, counted, pathsFrom, reads } from './prepush-folders.js';

const CODE = /\.(?:m?js|cjs|jsx|ts|tsx)$/;
/** A change here can reach any test. The push runs what names or imports the file, and says that the rest waits for the nightly run. */
export const SHARED = [
  /^package\.json$/, /^package-lock\.json$/, /^test\/helpers\//, /^test\/ui\/setup\.js$/,
  /^test\/suppress-expected-drift\.js$/, /^bin\/git-hooks\//, /^vitest[^/]*\.config\.[cm]?js$/,
];

// ── 1. Classification ───────────────────────────────────────────────────────
export function testKind(f) {
  if (/^test\/(?:[^/]+|comp-obs-branch\/[^/]+|integration\/[^/]+|golden\/[^/]+|design-review\/[^/]+|tracker\/[^/]+)\.test\.js$/.test(f)) return 'node';
  if (/^(?:test\/ui\/.+|src\/.+)\.test\.jsx?$/.test(f)) return 'ui';
  if (/^tests\/.+\.test\.js$/.test(f)) return 'tracker';
  return null;
}
/** Tests in a folder of a feature's own depend on all of that feature's source folders, also where they import only the way in. */
const COVERS = { 'test/design-review/': ['lib/design-review/', 'server/design-review/', 'src/design-review/'] };
const covered = (test, changed) => Object.entries(COVERS).find(([tests]) => test.startsWith(tests))?.[1].find((folder) => changed.some((f) => f.startsWith(folder)));
const MARK = /^(tree-wide|tree-wide, full run only|not tree-wide): \S/;
/**
 * The marks of a test file: 'tree-wide', 'tree-wide, full run only' or 'not tree-wide'. Only a comment line above the first
 * statement is one. The same words in a text or in a later comment are not. A test has one mark at most
 * (test/tree-wide-marks.test.js). This is the only reader of marks.
 */
export function marks(text) {
  const found = [];
  let rest = text.replace(/^\uFEFF?(?:#!.*)?/, '');
  for (let m; (m = /^\s*(?:\/\/(.*)|\/\*([^]*?)\*\/)/.exec(rest)); rest = rest.slice(m[0].length)) {
    for (const line of (m[1] ?? m[2]).split('\n')) {
      const mark = MARK.exec(line.replace(/^[\s*]+/, ''));
      if (mark) found.push(mark[1]);
    }
  }
  return found;
}
/** Words and pictures for people: they change no result. Everything else under docs/ is content, and so is a text that lies beside code. */
export const isProse = (f) => /^(?:docs\/.*|[^/]*)\.(?:md|txt)$/i.test(f) || /^docs\/.*\.(?:png|jpe?g|gif|webp|svg|ico)$/i.test(f);

/** What every test of a kind loads without an import that names it. */
export const SETUP = {
  node: ['test/suppress-expected-drift.js'],
  ui: ['vitest.config.js', 'test/helpers/git-env-scrub.js', 'test/ui/setup.js'],
  tracker: ['vitest.tracker.config.js', 'test/suppress-expected-drift.js'],
};

// ── 2. Import scan ──────────────────────────────────────────────────────────
const SPEC_RES = [
  /\bfrom\s*['"]([^'"]+)['"]/g,
  /\bimport\s*['"]([^'"]+)['"]/g,
  /\bimport\s*\(\s*['"]([^'"]+)['"]/g,
  /\brequire\s*\(\s*['"]([^'"]+)['"]/g,
];
const REEXPORT_RE = /\bexport\s+(?:\*(?:\s+as\s+\w+)?|\{[^}]*\})\s*from\s*['"]([^'"]+)['"]/g;

export function specifiers(text) {
  const out = new Set();
  for (const re of SPEC_RES) for (const m of text.matchAll(re)) out.add(m[1]);
  return out;
}

export function resolveSpec(fromFile, spec, files) {
  let base;
  if (spec.startsWith('@/')) base = posix.join('src', spec.slice(2));
  else if (spec.startsWith('.')) base = posix.join(posix.dirname(fromFile), spec);
  else return null;
  for (const c of [base, base + '.js', base + '.jsx', base + '.mjs', base + '.ts', base + '.tsx', base + '/index.js', base + '/index.jsx']) {
    if (files.has(c)) return c;
  }
  return null;
}

/**
 * What a changed test reaches by its name: the files under test/ that name it, then what imports one of those or names such a helper,
 * and so on until no file is new. A test passes it on only to what imports that test.
 */
function reachedByName(changed, files, text, known) {
  const reached = new Set(changed);
  const names = new Set(changed.filter(testKind).map((f) => posix.basename(f)));
  let open = [...files].filter((f) => CODE.test(f) && !reached.has(f)).map((f) => ({
    f, body: text(f), kind: testKind(f), imports: [...specifiers(text(f))].map((s) => resolveSpec(f, s, known)),
  }));
  for (let before = -1; before !== reached.size;) {
    before = reached.size;
    open = open.filter(({ f, body, kind, imports }) => {
      const helper = !kind && /^tests?\//.test(f);
      if (!imports.some((i) => reached.has(i)) && !((kind || helper) && [...names].some((name) => body.includes(name)))) return true;
      reached.add(f);
      if (helper) names.add(posix.basename(f));
      return false;
    });
  }
  return reached;
}

const builtFrom = new Map(); // a plan asks several times
const pathsOf = (body) => { if (!builtFrom.has(body)) builtFrom.set(body, builtPaths(body)); return builtFrom.get(body); };

/** Source file -> why it reads something that changed, for what no import says: a path put together in the code, or a package. */
function readers(changed, outside, files, text) {
  const found = new Map(), counts = counted([...files, ...changed]), skip = new Set(changed), owned = new Map();
  const paths = new Map(), pathsIn = (f) => { if (!paths.has(f)) paths.set(f, pathsFrom(f, pathsOf(text(f)))); return paths.get(f); };
  const readsIt = (f, c) => reads(pathsIn(f), c, counts, { code: CODE.test(c) });
  const hasOwner = (c) => { if (!owned.has(c)) owned.set(c, [...files].some((f) => CODE.test(f) && f !== c && readsIt(f, c)?.owner)); return owned.get(c); };
  for (const f of files) {
    if (!CODE.test(f) || skip.has(f)) continue;
    let why = null;
    for (const c of changed) { const one = readsIt(f, c); if (one && !(one.alone && hasOwner(c))) { why = one.why; break; } }
    why ??= outside.map((one) => usesOutside(f, text(f), one, files)).find(Boolean) ?? null;
    if (why) found.set(f, why);
  }
  return found;
}
/** A package, or a checkout beside this one with the file that looks for it (`link`). The runner settings only pass such a checkout on. */
function usesOutside(f, body, { name, link, sign }, files) {
  if (link && RUNNER_SETTINGS.has(f)) return null;
  const named = [...specifiers(body)].some((s) => s === name || s.startsWith(name + '/') || (link && resolveSpec(f, s, files) === link));
  return named || body.includes("'" + name + "'") || body.includes('"' + name + '"') || (sign && body.includes(sign)) ? 'uses ' + name : null;
}
const RUNNER_SETTINGS = new Set(['vite.config.js', ...Object.values(SETUP).flat().filter((f) => f.startsWith('vitest'))]);

/**
 * `named`: follow the difference to its end. A changed test file also brings everything that names it or uses a helper that does,
 * imports count at any depth (reachedByName), and so does the path of a program that loads a changed file. Gives `reach` as well.
 * `outside`: packages and neighbour checkouts that changed. `why`: the reason of each picked test.
 */
export function select(changed, files, readText, { named = false, outside = [] } = {}) {
  const changedSet = new Set(changed);
  const tests = [...files].filter(testKind);
  const known = new Set([...files, ...changed]); // a deleted file is still what a test imports
  const texts = new Map();
  const text = (f) => { if (!texts.has(f)) texts.set(f, readText(f)); return texts.get(f); };
  const read = changed.length || outside.length ? readers(changed, outside, files, text) : new Map();
  const sources = [...changed, ...read.keys()]; // what reads a changed file counts as changed
  // one level of re-export: a file that re-exports a changed file counts as changed
  const reexporters = new Set(), isSource = new Set(sources);
  for (const f of files) {
    if (!CODE.test(f) || isSource.has(f)) continue;
    for (const m of text(f).matchAll(REEXPORT_RE)) {
      const r = resolveSpec(f, m[1], known);
      if (r && isSource.has(r)) reexporters.add(f);
    }
  }
  const reach = new Set([...sources, ...reexporters, ...(named ? reachedByName(sources, files, text, known) : [])]);
  const pathPats = (named ? [...reach] : changed).filter((f) => !CODE.test(f) || !testKind(f)).map((f) => {
    const seg = f.split('/').map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    return { f, re: new RegExp(seg.map((s) => "['\"]" + s + "['\"]").join('\\s*,\\s*')) };
  });
  const reason = (t) => {
    if (changedSet.has(t)) return 'changed';
    const body = text(t), from = [...specifiers(body)].map((s) => resolveSpec(t, s, known)).find((r) => r && reach.has(r));
    if (read.has(t)) return read.get(t);
    if (from) return 'imports ' + from;
    const folder = covered(t, changed);
    if (folder) return 'covers ' + folder;
    const name = pathPats.find(({ f, re }) => body.includes(f) || re.test(body));
    if (name) return 'names ' + name.f;
    if (named && reach.has(t)) return 'uses a test or a helper that changed';
    return marks(body).includes('tree-wide') ? 'tree-wide' : null;
  };
  const why = {}, left = [];
  for (const t of tests) {
    const because = reason(t);
    if (because) why[t] = because;
    // Too slow for a push (it installs the package from the network): picked like any other test, else named as left out.
    else if (marks(text(t)).includes('tree-wide, full run only')) left.push(t);
  }
  const by = (k) => Object.keys(why).filter((t) => testKind(t) === k).sort();
  return { node: by('node'), ui: by('ui'), tracker: by('tracker'), left: left.sort(), why, ...(named && { reach }) };
}
