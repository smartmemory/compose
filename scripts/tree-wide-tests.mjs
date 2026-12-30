/**
 * Which test files depend on repository files they neither import nor name ("tree-wide" tests)?
 *
 * The quick push check (bin/prepush-select.js) picks tests by what they import and name, so it cannot see a test that lists a
 * folder of the repository. This reads the source of a test and of the helpers and scripts it uses and says what it does:
 *   - lists or copies a folder of the repository, also one whose name it takes from package.json,
 *   - hands a folder of the repository to a function of the program,
 *   - asks Git, npm, grep or find for the files of the repository,
 *   - starts the server and walks every mounted route,
 *   - uses a script of ours that opens repository files by itself.
 * A helper counts as soon as it is imported, and a file function under another name (`const list = readdirSync`) is the same one.
 * A folder the test made itself (mkdtemp) does not count. test/tree-wide-marks.test.js compares the answer with the marks, and
 * says what is not found here.
 *
 *   node scripts/tree-wide-tests.mjs [test file]...     print what was found
 */
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseAst } from 'vite';
import { resolveSpec, testKind } from '../bin/prepush-select.js';

const REPO = '/REPO'; // stands for the root of the checkout in every path worked out below
const HELPER = /^(?:test|tests|scripts)\//;
const LISTS = new Set(['readdir', 'readdirSync', 'opendir', 'opendirSync', 'glob', 'globSync']);
const COPIES = new Set(['cp', 'cpSync']);
const READS = new Set(['readFile', 'readFileSync', 'createReadStream', 'openSync']);
const STARTS = new Set(['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']);
const GIT_FILES = /\b(?:ls-files|ls-tree|grep|status|archive|clone|check-ignore|worktree)\b/;
const TOOL_FILES = /^(?:rg|grep|find|ls|tar|cp|rsync)\b/;
// What these give back is no path of the repository, whatever they were given.
const NOT_A_PATH = /^(?:mkdtemp|mkdtempSync|tmpdir|homedir|readFile|readFileSync|existsSync|statSync|lstatSync|createRequire|parse|stringify|createHash|spawn\w*|exec\w*|fork|readlinkSync|test|it|describe)$/;
const MAX = 200, MOST_ROUNDS = 400;
const FILE_FUNCTIONS = new Set([...LISTS, ...COPIES, ...READS, ...STARTS]);

// ── 1. Values: `own` = may be a folder made elsewhere, `repo` = built from the checkout, `strs` = the texts it can be ──
// `part` = lies in the checkout, but some of its name is only known while it runs (what package.json lists, for example)
const none = () => ({ repo: false, own: false, strs: new Set() });
const unknown = () => ({ repo: false, own: true, strs: new Set() });
const text = (s) => ({ repo: s.startsWith(REPO), own: false, strs: new Set([s]) });
function join(list) {
  const out = none();
  for (const v of list) {
    out.repo ||= v.repo; out.own ||= v.own; out.part ||= v.part;
    for (const s of v.strs) if (out.strs.size < MAX) out.strs.add(s);
  }
  return out;
}
/** Every combination of the texts, through `fn`. An unknown part leaves only what is known about where it lies. */
function combine(parts, fn) {
  const root = parts.findIndex((p) => p.repo);
  const part = root >= 0 && !parts.slice(0, root).some((p) => p.own) && (!!parts[root].part || parts.slice(root + 1).some((p) => p.own));
  const mixed = { repo: root >= 0, own: parts.some((p) => p.own), part, strs: new Set() };
  if (parts.some((p) => !p.strs.size)) return mixed;
  let rows = [[]];
  for (const p of parts) {
    rows = rows.flatMap((row) => [...p.strs].map((s) => [...row, s]));
    if (rows.length > MAX) return { ...mixed, own: true };
  }
  for (const row of rows) { try { mixed.strs.add(fn(...row)); } catch { mixed.own = true; } }
  mixed.repo ||= [...mixed.strs].some((s) => s.startsWith(REPO));
  return mixed;
}

const plain = (s) => s.startsWith('file://') ? s.slice(7) : s;

// ── 2. Scopes ──
class Scope {
  constructor(parent, mod) { this.parent = parent; this.mod = mod; this.names = new Map(); }
  add(name) { if (!this.names.has(name)) this.names.set(name, { name, mod: this.mod, inits: [], fn: null, link: null }); return this.names.get(name); }
  find(name) { for (let s = this; s; s = s.parent) if (s.names.has(name)) return s.names.get(name); return null; }
}
const isFn = (n) => n?.type === 'FunctionDeclaration' || n?.type === 'FunctionExpression' || n?.type === 'ArrowFunctionExpression';
function kids(n) {
  const out = [];
  for (const k in n) {
    const v = n[k];
    if (!v || typeof v !== 'object' || k === 'parent' || k === 'scope') continue;
    if (Array.isArray(v)) { for (const e of v) if (typeof e?.type === 'string') out.push(e); } else if (typeof v.type === 'string') out.push(v);
  }
  return out;
}
function names(pattern, out = []) {
  if (!pattern) return out;
  if (pattern.type === 'Identifier') out.push(pattern.name);
  else if (pattern.type === 'ObjectPattern') for (const p of pattern.properties) names(p.value ?? p.argument, out);
  else if (pattern.type === 'ArrayPattern') for (const p of pattern.elements) names(p, out);
  else if (pattern.type === 'AssignmentPattern') names(pattern.left, out);
  else if (pattern.type === 'RestElement') names(pattern.argument, out);
  return out;
}

/** What a name was called where a pattern takes it from: `list` in `{ readdirSync: list }` was readdirSync. */
function keys(pattern, out = new Map()) {
  if (pattern?.type !== 'ObjectPattern') return out;
  for (const p of pattern.properties) {
    const to = p.value?.type === 'AssignmentPattern' ? p.value.left : p.value;
    if (to?.type === 'Identifier' && !p.computed) out.set(to.name, p.key.name ?? p.key.value); else keys(to, out);
  }
  return out;
}

/** Give every node its scope and every name what is assigned to it. */
function bind(mod) {
  const visit = (node, scope) => {
    let here = scope;
    if (isFn(node)) {
      if (node.type === 'FunctionDeclaration' && node.id) scope.add(node.id.name).fn = node;
      here = new Scope(scope, mod);
      node.binds = node.params.map((p) => names(p).map((name) => here.add(name)));
      node.params.forEach((p, i) => { if (p.type === 'AssignmentPattern') for (const b of node.binds[i]) b.inits.push({ node: p.right, scope: here }); });
      node.returns = [];
    } else if (['BlockStatement', 'ForOfStatement', 'ForInStatement', 'ForStatement', 'CatchClause'].includes(node.type)) here = new Scope(scope, mod);
    node.scope = here;
    if (node.type === 'VariableDeclarator') {
      const key = keys(node.id);
      for (const name of names(node.id)) {
        const b = here.add(name);
        if (node.init) b.inits.push({ node: node.init, scope: here, key: key.get(name) });
        if (isFn(node.init) && node.id.type === 'Identifier') b.fn = node.init;
      }
    }
    if (node.type === 'ForOfStatement' || node.type === 'ForInStatement') {
      const left = node.left.type === 'VariableDeclaration' ? node.left.declarations[0].id : node.left;
      for (const name of names(left)) here.add(name).inits.push({ node: node.right, scope: here });
    }
    if (node.type === 'CatchClause') for (const name of names(node.param)) here.add(name);
    if (node.type === 'ImportDeclaration') {
      for (const s of node.specifiers) here.add(s.local.name).link = { spec: node.source.value, name: s.type === 'ImportSpecifier' ? s.imported.name ?? s.imported.value : s.type === 'ImportNamespaceSpecifier' ? '*' : 'default' };
    }
    if (node.type === 'AssignmentExpression') mod.assigns.push(node);
    for (const kid of kids(node)) { kid.parent = node; visit(kid, here); }
  };
  mod.scope = new Scope(null, mod);
  visit(mod.ast, mod.scope);
  for (const a of mod.assigns) for (const name of names(a.left)) a.scope.find(name)?.inits.push({ node: a.right, scope: a.scope, key: keys(a.left).get(name) });
  const returns = (node, fn) => {
    if (node.type === 'ReturnStatement' && node.argument) fn?.returns.push(node.argument);
    if (isFn(node)) { if (node.expression || node.body.type !== 'BlockStatement') node.returns.push(node.body); fn = node; }
    for (const kid of kids(node)) returns(kid, fn);
  };
  returns(mod.ast, null);
}

// ── 3. One test with the helpers and scripts it uses ──
export function treeWide(file, files, readText, parsed = new Map()) {
  const mods = new Map(), found = new Set();
  const load = (f) => {
    if (mods.has(f)) return mods.get(f);
    // Of the program only the values are read, and those are the same for every test: one reading serves all.
    const mod = parsed.get(f) ?? { file: f, assigns: [], ast: parseAst(readText(f).replace(/^#!.*/, ''), { jsx: /\.jsx$/.test(f) }) };
    mods.set(f, mod);
    if (!mod.scope) bind(mod);
    if (f !== file && !HELPER.test(f)) parsed.set(f, mod);
    return mod;
  };
  /**
   * The name behind an import, when it is in a helper or script of ours. In the program itself only a name with a value counts
   * (`folders.presets`): what its functions do is not read here.
   */
  function follow(b, depth = 0) {
    if (!b?.link || depth > 5) return b;
    const to = resolveSpec(b.mod.file, b.link.spec, files);
    if (!to || !/\.(?:m?js|jsx)$/.test(to)) return b;
    const real = behind(b, to, depth);
    return HELPER.test(to) || (real?.inits?.length && !real.fn) ? real : b;
  }
  function behind(b, to, depth) {
    const mod = load(to);
    for (const n of mod.ast.body) {
      if (n.type === 'ExportNamedDeclaration') {
        for (const s of n.specifiers) if ((s.exported.name ?? s.exported.value) === b.link.name) {
          return n.source ? follow({ mod, link: { spec: n.source.value, name: s.local.name } }, depth + 1) : follow(mod.scope.find(s.local.name), depth + 1);
        }
      }
      if (n.type === 'ExportAllDeclaration') { const via = follow({ mod, link: { spec: n.source.value, name: b.link.name } }, depth + 1); if (via && !via.link) return via; }
      if (n.type === 'ExportDefaultDeclaration' && b.link.name === 'default') return n.declaration.type === 'Identifier' ? mod.scope.find(n.declaration.name) : (n.whole ??= { mod, inits: isFn(n.declaration) ? [] : [{ node: n.declaration }], fn: isFn(n.declaration) ? n.declaration : null });
    }
    return mod.scope.names.get(b.link.name) ?? b;
  }
  /** Is this a function of the program itself (not of a helper, not of a package)? */
  function isProgram(callee) {
    const root = callee.type === 'MemberExpression' ? callee.object : callee;
    const link = root.type === 'Identifier' ? root.scope?.find(root.name)?.link : null;
    const to = link && resolveSpec(modOf(root).file, link.spec, files);
    return !!to && !HELPER.test(to);
  }
  /** What a name stands for; also `all.name` after `import * as all`. */
  const lookup = (n) => {
    if (n.type === 'Identifier') return follow(n.scope?.find(n.name));
    if (n.type !== 'MemberExpression' || n.computed || n.object.type !== 'Identifier') return null;
    const b = n.object.scope?.find(n.object.name);
    return b?.link?.name === '*' ? follow({ mod: b.mod, link: { spec: b.link.spec, name: n.property.name } }) : null;
  };
  /**
   * The name a function goes by where it comes from: readdirSync for `import { readdirSync as list }`, `const list = readdirSync`,
   * `const list = fs.readdirSync`, `const { readdirSync: list } = fs`. One of the test's own is not the one of the file system.
   */
  function named(id, depth = 0) {
    const b = id.scope?.find(id.name);
    if (b?.fn) return '';
    const real = b?.link ? follow(b) : b;
    if (real?.link) return real.link.name;
    return (real && !real.fn && alias(real, depth)) || (b?.link?.name ?? id.name);
  }
  /** The file function a name was given, if it was given one. */
  function alias(b, depth) {
    if (depth > 5) return '';
    for (const { node, key } of b.inits ?? []) {
      const name = key ?? nameOf(node, depth + 1);
      if (FILE_FUNCTIONS.has(name)) return name;
    }
    return '';
  }
  function nameOf(n, depth = 0) {
    if (n.type === 'Identifier') return named(n, depth);
    if (n.type === 'MemberExpression') return n.computed ? (typeof n.property.value === 'string' ? n.property.value : '') : n.property.name;
    // promisify(execFile) and readdirSync.bind(fs) still are what they were made from
    if (n.type === 'CallExpression' && n.arguments[0] && nameOf(n.callee, depth) === 'promisify') return nameOf(n.arguments[0], depth);
    if (n.type === 'CallExpression' && n.callee.type === 'MemberExpression' && n.callee.property.name === 'bind') return nameOf(n.callee.object, depth);
    return '';
  }

  // Names and functions refer to each other in circles, so what each can be is worked out in rounds, until a round adds nothing.
  let round = 0;
  const known = new Map(), open = new Set();
  function value(n) {
    if (!n) return unknown();
    const old = known.get(n);
    if (old?.round === round) return old.v;
    const entry = { round, v: old?.v ?? none() };
    known.set(n, entry);
    return (entry.v = worth(n));
  }
  /** What a name or a function was found to be so far. */
  function sofar(thing) { open.add(thing); return (thing.is ??= none()); }
  function settle(roots) {
    for (let more = true; more;) {
      if (++round > MOST_ROUNDS) throw new Error('too much to work out');
      more = false;
      for (const n of roots) value(n);
      for (const thing of open) {
        const now = join([thing.is, ...(thing.inits?.map((i) => i.node) ?? thing.returns).map(value)]);
        if (now.repo !== thing.is.repo || now.own !== thing.is.own || !!now.part !== !!thing.is.part || now.strs.size !== thing.is.strs.size) { thing.is = now; more = true; }
      }
    }
  }
  function worth(n) {
    const src = n.type === 'MemberExpression' ? n : null;
    switch (n.type) {
      case 'Literal': return typeof n.value === 'string' ? text(n.value) : none();
      case 'TemplateLiteral': return combine(n.quasis.flatMap((q, i) => [text(q.value.cooked ?? ''), ...(n.expressions[i] ? [value(n.expressions[i])] : [])]), (...s) => s.join(''));
      case 'BinaryExpression': return n.operator === '+' ? combine([value(n.left), value(n.right)], (a, b) => a + b) : none();
      case 'ConditionalExpression': return join([value(n.consequent), value(n.alternate)]);
      case 'LogicalExpression': return join([value(n.left), value(n.right)]);
      case 'AwaitExpression': case 'SpreadElement': case 'ChainExpression': return value(n.argument ?? n.expression);
      case 'ArrayExpression': return join(n.elements.filter(Boolean).map(value));
      case 'ObjectExpression': return join(n.properties.map((p) => value(p.type === 'SpreadElement' ? p.argument : p.value)));
      case 'Identifier': {
        const b = lookup(n);
        if (!b) return n.name === '__dirname' ? text(path.posix.dirname(REPO + '/' + file)) : unknown();
        return b.link || (!b.inits.length && !b.fn) ? unknown() : sofar(b);
      }
      case 'MemberExpression': {
        const meta = src.object.type === 'MetaProperty' && src.property.name;
        const of = lookup(n);
        if (of?.inits?.length && !of.fn) return sofar(of);
        const at = REPO + '/' + modOf(n).file;
        if (meta === 'url') return text('file://' + at).strs.size ? { ...text('file://' + at), repo: true } : unknown();
        if (meta === 'filename') return text(at);
        if (meta === 'dirname') return text(path.posix.dirname(at));
        return src.property.name === 'pathname' ? combine([value(n.object)], plain) : value(n.object);
      }
      case 'NewExpression': case 'CallExpression': return called(n);
      default: return isFn(n) ? none() : unknown();
    }
  }
  const modOf = (n) => { let at = n; while (at.parent) at = at.parent; return [...mods.values()].find((m) => m.ast === at); };
  function called(n) {
    const name = nameOf(n.callee), args = n.arguments.map(value);
    if (name === 'cwd') return text(REPO);
    if (NOT_A_PATH.test(name) || (n.callee.object?.name ?? '').startsWith('require')) return unknown();
    if (name === 'join') return n.callee.type === 'MemberExpression' && value(n.callee.object).strs.size ? join([value(n.callee.object)]) : combine(args, (...s) => path.posix.join(...s));
    if (name === 'resolve') return combine(args, (...s) => path.posix.resolve(REPO, ...s));
    if (name === 'dirname') return combine(args, (s) => path.posix.dirname(s));
    if (name === 'URL' && args.length === 2) return combine(args, (a, b) => decodeURIComponent(new URL(a, b).href));
    if (['fileURLToPath', 'URL', 'realpathSync', 'realpath', 'String', 'normalize', 'toString'].includes(name) && args.length) return combine(args.slice(0, 1), plain);
    const b = lookup(n.callee);
    if (b?.fn) return sofar(b.fn);
    // An unknown function: what it answers may hold what it was given, and what it is a method of.
    const given = join([...args, ...(n.callee.type === 'MemberExpression' ? [value(n.callee.object)] : [])]);
    return { ...given, own: true };
  }
  /** What a call gives to the names of the function. */
  function pass(fn, given) {
    fn.passed ??= new Set();
    for (const [i, arg] of given.entries()) {
      if (fn.passed.has(arg)) continue;
      fn.passed.add(arg);
      for (const b of fn.binds[i] ?? []) b.inits.push({ node: arg });
    }
  }

  // ── 4. What the code that is used does ──
  const used = new Set();
  let walks = false, serves = false;
  const at = (v) => [...v.strs].map(plain).filter((s) => s.startsWith(REPO) || !s.startsWith('/')).map((s) => path.posix.relative(REPO, path.posix.resolve(REPO, s)) || '.');
  /** The repository folder a path lies in: from the checkout, or only plain relative text. */
  const inRepo = (v) => v.repo || (!v.own && at(v).length > 0);
  const say = (what, v) => found.add(what + ' ' + ([...new Set(at(v))].slice(0, 4).join(', ') || '(worked out while it runs)'));
  const calls = [];
  function use(node) {
    if (used.has(node)) return;
    used.add(node);
    if ((node.type === 'Identifier' || node.type === 'MemberExpression') && node.scope) {
      const b = lookup(node);
      if (b?.fn) { load(b.mod.file); use(b.fn); }
      for (const i of b?.inits ?? []) if (b.mod.file !== file && HELPER.test(b.mod.file)) use(i.node);
    }
    if (node.type === 'CallExpression') {
      calls.push(node);
      const b = lookup(node.callee);
      if (b?.fn) pass(b.fn, node.arguments);
      // [..].map((dir) => ..): the callback gets the entries
      if (node.callee.type === 'MemberExpression') for (const cb of node.arguments) {
        const fn = isFn(cb) ? cb : cb.type === 'Identifier' ? lookup(cb)?.fn : null;
        if (fn) pass(fn, [node.callee.object]);
      }
    }
    if (node.type === 'MemberExpression' && ['_router', 'stack'].includes(node.property.name) && /router/.test(node.object.name ?? '_router')) walks = true;
    // What a file brings in runs, also when no name is taken from it (`import './helpers/check.js'`).
    if (/^(?:Import|ExportNamed|ExportAll)Declaration$/.test(node.type) && node.source) bring(node, modOf(node));
    for (const kid of kids(node)) {
      // a named function counts when somebody uses its name
      const named = (isFn(kid) && kid.type === 'FunctionDeclaration') || (isFn(kid) && node.type === 'VariableDeclarator');
      if (!named || (modOf(node)?.file === file)) use(kid);
    }
  }
  function bring(node, mod) {
    const to = resolveSpec(mod.file, node.source.value, files);
    if (to && HELPER.test(to) && /\.(?:m?js|jsx)$/.test(to)) load(to);
  }
  // Of a helper: what runs when it is loaded. A function or a value of it counts when somebody uses its name.
  const runs = (mod) => { for (const top of mod.ast.body) if (top.source) bring(top, mod); else if (top.type.endsWith('Statement')) use(top); };
  use(load(file).ast);
  const size = () => used.size + mods.size;
  for (let n = -1; n !== size();) { n = size(); for (const m of [...mods.values()]) if (m.file !== file && HELPER.test(m.file)) runs(m); }

  const ROLES = [LISTS, COPIES, READS, STARTS];
  const telling = calls.filter((c) => c.arguments.length && ROLES.some((set) => set.has(nameOf(c.callee))));
  // The program's own functions are not read, so a folder of ours that is handed to one counts as listed there.
  const handed = calls.filter((c) => c.arguments.length && !telling.includes(c) && isProgram(c.callee));
  const recursive = (o) => !!o && (o.type !== 'ObjectExpression' || o.properties.some((p) => p.type === 'SpreadElement' || (p.key.name === 'recursive' && p.value.value !== false)));
  // Where a started program runs: `git -C <folder>`, else the `cwd` option
  const cwdOf = (c) => {
    const args = c.arguments[1]?.type === 'ArrayExpression' ? c.arguments[1].elements : [], at = args.findIndex((a) => a?.value === '-C');
    if (c.arguments[0].value === 'git' && at >= 0 && args[at + 1] && args[at + 1].type !== 'SpreadElement') return args[at + 1];
    return c.arguments.at(-1).type === 'ObjectExpression' ? c.arguments.at(-1).properties.find((p) => p.key?.name === 'cwd')?.value : null;
  };
  settle([...telling.flatMap((c) => [...c.arguments.slice(0, 2), cwdOf(c)]), ...handed.flatMap((c) => c.arguments)].filter(Boolean));
  for (const c of handed) for (const v of c.arguments.map(value)) {
    const dirs = v.repo ? at({ strs: [...v.strs].filter((s) => plain(s).startsWith(REPO + '/')) }).filter((p) => p !== '.' && !files.has(p) && [...files].some((f) => f.startsWith(p + '/'))) : [];
    if (dirs.length) found.add('hands the program ' + [...new Set(dirs)].slice(0, 4).join(', '));
  }
  for (const c of telling) {
    const name = nameOf(c.callee), first = value(c.arguments[0]);
    if (LISTS.has(name) && inRepo(first)) say('lists', first);
    if (COPIES.has(name) && inRepo(first) && at(first).some((p) => !files.has(p))) say('copies', first);
    // `cpSync(join(ROOT, name), .., { recursive: true })` with names from package.json: whole folders, whichever they are
    else if (COPIES.has(name) && first.part && recursive(c.arguments[2])) found.add('copies what it picks from the checkout while it runs');
    if (READS.has(name) && modOf(c).file.startsWith('scripts/') && inRepo(first)) say('its script reads', first);
    if (STARTS.has(name)) {
      const words = [...first.strs, ...(c.arguments[1] ? value(c.arguments[1]).strs : [])].join(' ');
      if (/server\/index\.js/.test(words)) serves = true;
      const place = cwdOf(c) ? value(cwdOf(c)) : text(REPO);
      const asks = (/^git\b/.test(words) && GIT_FILES.test(words)) || TOOL_FILES.test(words) || (/^npm\b/.test(words) && /\bpack\b/.test(words));
      if (asks && inRepo(place)) say(words.slice(0, 40).replace(/\s+/g, ' ') + ' in', place);
      for (const m of words.matchAll(/test\/helpers\/[\w-]+\.m?js/g)) if (files.has(m[0]) && /\b_router\b|router\.stack/.test(readText(m[0]))) walks = true;
    }
  }
  if (walks && serves) found.add('starts the server and walks every mounted route');
  return [...found].sort();
}

// ── 5. The whole checkout ──
export function everyTest(root = fileURLToPath(new URL('..', import.meta.url))) {
  const files = new Set(execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26 }).split('\n').filter(Boolean));
  const kept = new Map(), parsed = new Map();
  const readText = (f) => { if (!kept.has(f)) kept.set(f, readFileSync(path.join(root, f), 'utf8')); return kept.get(f); };
  const tests = [...files].filter(testKind).sort();
  return { tests, readText, reasons: (f) => treeWide(f, files, readText, parsed) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { tests, reasons } = everyTest();
  const part = /^(\d+)\/(\d+)$/.exec(process.argv[2] ?? ''); // 1/4: the first of four parts
  const asked = part ? tests.filter((_f, i) => i % part[2] === part[1] - 1) : process.argv.length > 2 ? process.argv.slice(2) : tests;
  for (const f of asked) {
    let why; try { why = reasons(f); } catch (err) { why = ['NOT READ: ' + err.message.split('\n')[0]]; }
    if (why.length) console.log(f + '\n    ' + why.join('\n    '));
  }
}
