// COMP-PREPUSH-NO-REDUNDANT-RUNS-1: what a test result depends on beside the commit, for bin/prepush-select.js: node, the Stratum engine,
// the installed version of every package, and the checkouts beside this one whose code the tests load.
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { gitSync } from '../lib/git-process.js';
import { checkEngine, repoUsesEngine } from '../lib/preflight.js';
import { engineContent } from './prepush-results.js';

const ENGINE = '@smartmemory/stratum'; // a record names its code (engineContent), not its version
const LOOSE = ' with changes'; // a version or commit that says nothing certain about the files: it is equal to nothing, not even itself
const short = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 12);

function git(args, cwd = '.') {
  const r = gitSync(args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error('git ' + args.join(' ') + ' failed');
  return r.stdout;
}
/** The files here that are not as in the commit. Ignored submodules count. */
const changes = (cwd) => git(['status', '--porcelain', '-z', '--untracked-files=all', '--ignore-submodules=none'], cwd).split('\0').filter(Boolean);

/** Which commit is checked out here, and the first file that differs from it. Throws when Git cannot say. */
function checkedOut() {
  // The hook's own data, and a link to the packages of another checkout, are no part of the version.
  const loose = changes().find((line) => line !== '?? node_modules' && !line.startsWith('?? .compose/data/'));
  const root = realpathSync(git(['rev-parse', '--show-toplevel']).replace(/\n$/, ''));
  return { root, head: git(['rev-parse', 'HEAD']).trim(), clean: !loose, loose: loose?.slice(3) ?? null, node: process.version };
}

// ── 1. Packages ─────────────────────────────────────────────────────────────
/** Calls `visit(name, folder, linked, package.json)` for every package in a node_modules folder. */
function eachPackage(folder, visit) {
  const list = (at) => { try { return readdirSync(at, { withFileTypes: true }); } catch (e) { if (e.code === 'ENOENT') return []; throw e; } };
  for (const e of list(folder)) {
    if (e.name.startsWith('.')) continue;
    for (const [name, one] of e.name.startsWith('@') ? list(join(folder, e.name)).map((x) => [e.name + '/' + x.name, x]) : [[e.name, e]]) {
      const at = join(folder, name);
      if (existsSync(join(at, 'package.json'))) visit(name, at, one.isSymbolicLink(), JSON.parse(readFileSync(join(at, 'package.json'), 'utf8')));
    }
  }
}

/** Name -> version of every installed package. Packages inside another one belong to that one. What is made for one system only is left out: a box has its own. */
export function installedPackages(root = '.') {
  const found = {};
  const inside = (folder) => {
    const all = [];
    eachPackage(join(folder, 'node_modules'), (name, at, _linked, { version, os, cpu }) => { if (!os && !cpu) all.push(name + '@' + version, ...inside(at)); });
    return all;
  };
  eachPackage(join(root, 'node_modules'), (name, at, linked, { version, os, cpu }) => {
    if (os || cpu || name === ENGINE) return;
    const own = linked ? [] : inside(at).sort();
    found[name] = version + (own.length ? ' + ' + short(own) : '') + (linked ? LOOSE : '');
  });
  return found;
}

/** The changed packages and every installed one that needs one of them, at any depth. */
function withDependents(changed, root = '.') {
  const needs = [], reached = new Set(changed);
  eachPackage(join(root, 'node_modules'), (name, _at, _linked, app) => needs.push([name, Object.keys({ ...app.dependencies, ...app.peerDependencies, ...app.optionalDependencies })]));
  for (let before = -1; before !== reached.size;) {
    before = reached.size;
    for (const [name, all] of needs) if (all.some((one) => reached.has(one))) reached.add(name);
  }
  return reached;
}

// ── 2. Checkouts beside this one ────────────────────────────────────────────
/** As the `link` file of each finds it: `env` names another folder or `none`, else the first of `at` that is there. */
const BESIDE = {
  cadence: { name: '@cadence/ui', link: 'lib/cadence-ui-link.js', sign: '__CADENCE_UI__', env: 'COMPOSE_CADENCE_UI_DIR', at: ['../../forge/cadence/ui', '../../../../forge/cadence/ui'] },
  'stratum-ui': { name: '@smartmemory/stratum-ui', link: 'lib/stratum-ui-link.js', sign: '__STRATUM_UI__', env: 'COMPOSE_STRATUM_UI_DIR', at: ['../stratum/ui', '../../../stratum/ui'] },
  wiki: { name: '@wiki/components', link: 'lib/wiki-components-link.js', sign: '__WIKI_COMPONENTS__', env: 'COMPOSE_WIKI_COMPONENTS_DIR', at: ['../wiki/ui/packages/wiki-components', '../../../wiki/ui/packages/wiki-components'] },
};

/** The commit of each checkout beside this one, null when there is none. */
function besideCommits(root, env = process.env) {
  const commit = ({ link, env: key, at }) => {
    if (!existsSync(join(root, link)) || env[key] === 'none') return null;
    const folder = (env[key] ? [env[key]] : at).map((one) => resolve(root, one)).find((one) => existsSync(join(one, 'src')));
    if (!folder) return null;
    try { return git(['rev-parse', 'HEAD'], folder).trim() + (changes(folder).length ? LOOSE : ''); } catch { return 'no commit' + LOOSE; }
  };
  return Object.fromEntries(Object.entries(BESIDE).map(([key, one]) => [key, commit(one)]));
}

// ── 3. Together ─────────────────────────────────────────────────────────────
/** All of it. `error` when something besides the commit cannot be read: then no result counts and none is recorded. */
export function surroundings() {
  const here = checkedOut();
  try {
    let engine = null;
    if (repoUsesEngine('.')) {
      const seen = checkEngine({ requireFrom: resolve('package.json'), probe: false });
      if (!seen.ok) throw new Error('the Stratum engine cannot be read');
      engine = engineContent(seen.fingerprint);
    }
    return { ...here, engine, installed: installedPackages(), beside: besideCommits(here.root) };
  } catch (e) { return { ...here, error: e.message }; }
}
/** The same in a few words, to compare later. */
export const inShort = ({ installed, ...now }) => ({ ...now, installed: installed ? short(installed) : null });

const CHANGED = {
  root: 'this is another checkout', head: 'another commit is checked out', clean: 'files changed', loose: 'files changed', node: 'node is another version',
  engine: 'the Stratum engine changed', installed: 'the installed packages changed', beside: 'a checkout beside this one changed', error: 'the surroundings cannot be read',
};
/** What is different between two moments (inShort), or null. */
export const changedBetween = (then, now) => Object.keys(CHANGED).filter((k) => JSON.stringify(then?.[k] ?? null) !== JSON.stringify(now[k] ?? null)).map((k) => CHANGED[k])[0] ?? null;

const other = (then, now) => then !== now || (typeof now === 'string' && now.endsWith(LOOSE));
/** What differs around a recorded result, for select(): packages with all that need them, and checkouts. What the record does not state is not compared. */
export function outsideSince({ installed, beside }, now) {
  const names = installed ? [...new Set([...Object.keys(installed), ...Object.keys(now.installed)])].filter((n) => other(installed[n], now.installed[n])) : [];
  const checkouts = Object.entries(BESIDE).filter(([key]) => beside && key in beside && other(beside[key], now.beside[key])).map(([, one]) => one);
  return [...[...(names.length ? withDependents(names) : [])].map((name) => ({ name })), ...checkouts];
}
/** One text for records with the same surroundings: they are compared once. */
export const aroundKey = ({ installed, beside }) => short([installed ?? null, beside ?? null]);
