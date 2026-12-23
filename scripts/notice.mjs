/**
 * Writes NOTICE from the release build: Compose's own notice, then every package whose code ended up in dist/, with
 * its copyright lines and licence text. `npm run build:package` runs it as a Vite plugin (COMPOSE_NOTICE=write|check|off),
 * so the file says what this very build contains. A package with an unknown or missing licence fails the build.
 */
import { existsSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

// 1. What is allowed, and what the packages themselves leave out

const OWN = /^@(smartmemory|cadence|wiki)\//;
const ALLOWED = new Set(['MIT', 'ISC', '0BSD', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', 'OFL-1.1']);
const CHOSEN = { 'dompurify|(MPL-2.0 OR Apache-2.0)': 'Apache-2.0' };
/** These ship no licence file. The licence is the one in their package.json, the name is their author. */
const NO_LICENCE_FILE = {
  '@pixi/colord': 'Copyright (c) Vlad Shilov (package.json author; the package ships no licence file)',
  fastdom: 'Copyright (c) 2016 Wilson Page <wilsonpage@me.com>',
  'react-remove-scroll-bar': 'Copyright (c) Anton Korzunov (package.json author; the package ships no licence file)',
};
const MIT_TERMS = `Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;

const RULE = '='.repeat(80);
const LINE = '-'.repeat(80);
export const THIRD_PARTY_HEADING = 'THIRD-PARTY SOFTWARE IN THE BUILT WEB APP (dist/)';

// 2. From the files of the build to packages

/** The nearest package.json above `file` that has a name and a version, or null. */
function packageAbove(file) {
  for (let dir = dirname(file); ; dir = dirname(dir)) {
    const manifest = join(dir, 'package.json');
    if (existsSync(manifest)) {
      const pkg = JSON.parse(readFileSync(manifest, 'utf8'));
      if (pkg.name && pkg.version) return { dir, name: pkg.name, version: pkg.version, declared: licenceField(pkg) };
    }
    if (dirname(dir) === dir) return null;
  }
}

function licenceField(pkg) {
  const field = pkg.license ?? pkg.licenses;
  const one = (entry) => (typeof entry === 'string' ? entry : entry?.type);
  return (Array.isArray(field) ? field.map(one).join(' OR ') : one(field)) ?? null;
}

/** Third-party packages behind `files` (absolute paths; Vite queries allowed), one entry for each name and version. */
export function packagesOf(files) {
  const found = new Map();
  const homeless = [];
  for (const id of files) {
    const file = id.replace(/[?#].*$/, '');
    if (!existsSync(file)) { homeless.push(id); continue; }
    const pkg = packageAbove(realpathSync(file));
    if (!pkg) { homeless.push(id); continue; }
    if (!OWN.test(pkg.name)) found.set(`${pkg.name}@${pkg.version}`, pkg);
  }
  if (homeless.length) throw new Error(`NOTICE: no package found for bundled files: ${homeless.slice(0, 5).join(', ')}`);
  return [...found.values()].sort((a, b) => (a.name + a.version < b.name + b.version ? -1 : 1));
}

/**
 * Vite and the CommonJS plugin inside it write small helpers of their own into the bundle. They have no file, so their
 * licences are read from Vite's LICENSE.md. `ids`: the virtual modules of the build.
 */
export function helperPackages(ids, viteDir) {
  const unknown = ids.filter((id) => !/^\0(vite\/|commonjs)/.test(id));
  if (unknown.length) throw new Error(`NOTICE: helper code of unknown origin in the bundle: ${unknown.map((id) => id.slice(1)).join(', ')}`);
  if (!ids.length) return [];
  const { version } = JSON.parse(readFileSync(join(viteDir, 'package.json'), 'utf8'));
  const all = readFileSync(join(viteDir, 'LICENSE.md'), 'utf8').replace(/\r/g, '');
  const entry = (name, text) => {
    if (!text || !/Permission is hereby granted/.test(text)) throw new Error(`NOTICE: no licence text for ${name} in the LICENSE.md of vite ${version}`);
    return { name, version, declared: 'MIT', text: text.trim() };
  };
  const found = [];
  if (ids.some((id) => id.startsWith('\0commonjs'))) {
    const section = all.split(/^## /m).find((part) => part.split('\n')[0].includes('@rollup/plugin-commonjs'));
    const quoted = section?.split('\n').filter((line) => line.startsWith('>')).map((line) => line.replace(/^> ?/, ''));
    found.push(entry('@rollup/plugin-commonjs inside vite', quoted?.join('\n')));
  }
  if (ids.some((id) => id.startsWith('\0vite/'))) found.push(entry('vite', all.split(/^# Licenses of bundled/m)[0].match(/^MIT License$[^]*/m)?.[0]));
  return found;
}

// 3. Licence texts

function shipped(dir, pattern) {
  return readdirSync(dir).filter((name) => pattern.test(name)).sort()
    .map((name) => readFileSync(join(dir, name), 'utf8').replace(/\r/g, '').trim()).filter(Boolean);
}

function licenceOf(pkg) {
  let text = pkg.text ?? shipped(pkg.dir, /^(licen[cs]e|copying)/i).join('\n\n');
  let licence = CHOSEN[`${pkg.name}|${pkg.declared}`] ?? pkg.declared;
  if (!licence && /Permission is hereby granted, free of charge/.test(text) && /\bMIT\b/.test(text)) licence = 'MIT';
  if (!ALLOWED.has(licence)) return { problem: `${pkg.name} ${pkg.version}: licence ${licence ?? 'not stated'} is not on the list` };
  if (!text && licence === 'MIT' && NO_LICENCE_FILE[pkg.name]) text = `${NO_LICENCE_FILE[pkg.name]}\n\n${MIT_TERMS}`;
  if (!text) return { problem: `${pkg.name} ${pkg.version}: no licence file` };
  return { licence, text };
}

const isCopyrightLine = (line) => /^\s*(copyright\b|\(c\)|©)/i.test(line) && /\(c\)|©|\d{4}|copyright [A-Z]/i.test(line)
  && !/copyright (notice|holder|owner|license|statement)/i.test(line);
const isTitleLine = (line) => /^[\s#*_=-]*((the )?(mit|isc|bsd)( license)?( \((mit|isc)\))?:?)?[\s*_]*$/i.test(line);

/**
 * The copyright lines above the terms go to the package's entry. From the first line of the terms on, nothing moves:
 * a clause can start with "(c)", and a text can hold a second licence with its own copyright line.
 */
function splitText(text) {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => !isTitleLine(line) && !isCopyrightLine(line));
  const head = start < 0 ? lines : lines.slice(0, start);
  return {
    copyright: head.filter(isCopyrightLine).map((line) => line.trim()),
    terms: [...head.filter((line) => !isCopyrightLine(line)), ...(start < 0 ? [] : lines.slice(start))],
  };
}

/** Equal terms print once, so the key ignores the title, markup, quotes and line breaks. */
const termsKey = (terms) => terms.join(' ').replace(/^\s*#*\s*(the )?(mit|isc) license( \(mit\)|\(mit\))?:?\s*/i, '')
  .replace(/[*_>`]/g, '').replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim().toLowerCase();

// 4. The file

/** The part of NOTICE that is ours: everything above the third-party heading. */
export function ownNotice(current) {
  const at = current.indexOf(`${RULE}\n${THIRD_PARTY_HEADING}`);
  return (at < 0 ? current : current.slice(0, at)).trim();
}

export function renderNotice(own, packages) {
  const groups = new Map();
  const problems = [];
  const notices = [];
  for (const pkg of packages) {
    const { licence, text, problem } = licenceOf(pkg);
    if (problem) { problems.push(problem); continue; }
    const { copyright, terms } = splitText(text);
    const key = termsKey(terms);
    if (!groups.has(key)) groups.set(key, { text: terms.join('\n').replace(/\n{3,}/g, '\n\n').trim(), entries: [] });
    groups.get(key).entries.push([`${pkg.name} ${pkg.version} (${licence})`, ...copyright.map((line) => `    ${line}`)]);
    for (const notice of pkg.text ? [] : shipped(pkg.dir, /^notice/i)) notices.push(`${LINE}\nNotice shipped with ${pkg.name}\n\n${notice}`);
  }
  if (problems.length) {
    throw new Error(`NOTICE: ${problems.length} bundled package(s) need a look before a release (scripts/notice.mjs):\n  ${problems.join('\n  ')}`);
  }
  const head = `${RULE}
${THIRD_PARTY_HEADING}

Written by scripts/notice.mjs during \`npm run build:package\`. Do not edit by hand.
The files in dist/ contain code from the packages below. Each package stays
under its own licence, printed here with its copyright lines.
DOMPurify is offered under MPL-2.0 or Apache-2.0. It is used here under Apache-2.0.
${RULE}`;
  const parts = [...groups.values()].sort((a, b) => b.entries.length - a.entries.length)
    .map((group, i) => `${LINE}\n[${i + 1}] Packages\n\n${group.entries.flat().join('\n')}\n\nLicence text\n\n${group.text}`);
  return `${[own, head, ...parts, ...notices].join('\n\n').replace(/[ \t]+$/gm, '')}\n`;
}

// 5. Vite

/** Collects what lands in the bundle and its workers. `mode`: write, check (fail when NOTICE is out of date) or off. */
export function noticePlugin({ mode, root }) {
  const on = mode === 'write' || mode === 'check';
  if (!on && mode && mode !== 'off') throw new Error(`COMPOSE_NOTICE must be write, check or off, not ${mode}`);
  const files = new Set();
  const helpers = new Set();
  const target = join(root, 'NOTICE');
  const isFile = (id) => !id.startsWith('\0') && id.startsWith('/');
  let text = null;
  const collect = (context, bundle) => {
    for (const out of Object.values(bundle)) {
      if (out.type === 'chunk') {
        for (const [id, module] of Object.entries(out.modules)) {
          if (!module.renderedLength) continue;
          if (isFile(id)) files.add(id);
          else if (!/^\0\/|\?commonjs-/.test(id)) helpers.add(id); // the rest wraps a file that is listed itself
        }
      } else if (/\.css$/.test(out.fileName) && /--tw-/.test(String(out.source))) {
        files.add(join(root, 'node_modules/tailwindcss/package.json')); // its base styles are part of the CSS
      } else {
        for (const name of out.originalFileNames ?? []) files.add(resolve(root, name));
      }
    }
    // Style sheets render to nothing as modules, and an @import inside one is only a watched file.
    for (const id of [...context.getModuleIds(), ...context.getWatchFiles()]) if (isFile(id) && /\.css(\?|$)/.test(id)) files.add(id);
  };
  return {
    main: {
      name: 'compose-notice', apply: () => on, enforce: 'post',
      generateBundle: { order: 'post', handler(_, bundle) {
        collect(this, bundle);
        text = renderNotice(ownNotice(readFileSync(target, 'utf8')), [
          ...packagesOf(files), ...helperPackages([...helpers], join(root, 'node_modules/vite'))]);
        if (mode === 'check' && text !== readFileSync(target, 'utf8')) throw new Error('NOTICE is out of date: run npm run build:package and commit it');
      } },
      writeBundle() { if (mode === 'write') writeFileSync(target, text); },
    },
    worker: () => (on ? [{ name: 'compose-notice-worker', generateBundle(_, bundle) { collect(this, bundle); } }] : []),
  };
}
