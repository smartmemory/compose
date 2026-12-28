/**
 * The installed packages of a project in its private copy. They are copied, because a build may install others. A package that is only
 * linked from another folder of the person stays a link, and that folder is closed for writing during the build.
 */
import { constants, existsSync, lstatSync, mkdirSync, readlinkSync, realpathSync, symlinkSync } from 'node:fs';
import { cp, rm } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { paths } from './git.js';
import { regularPath } from './inputs.js';
import { assertOwned, checkpoint, contains } from './record.js';

const isLink = path => Boolean(lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink());

/** Copy what the project has installed. A kept build gave its copy back, so a retry or a resume asks for it again. */
export async function prepareModules(work, signal) {
  const places = modulePlaces(work);
  for (const file of places) await copyModules(work, file, places, signal);
}

/** A kept build does not hold on to the installed packages Compose copied. What an agent installed itself stays. */
export async function dropModules(work) {
  const copied = [...work.dependencies ?? [], ...(work.copying ? [work.copying] : [])];
  if (!copied.length) return;
  assertOwned(work);
  for (const file of copied) await rm(regularPath(work.root, file), { recursive: true, force: true });
  checkpoint(work, work.phase, { dependencies: [], copying: null });
}

// In a workspace every package can have a node_modules of its own. The one at the top comes first.
function modulePlaces(work) {
  const packages = paths(work.target, 'ls-tree', '-r', '--name-only', '-z', '--full-tree', work.base)
    .filter(file => basename(file) === 'package.json' && !/(?:^|\/)node_modules\//.test(file)).map(file => dirname(file));
  return [...new Set(['', work.subdir, ...packages.map(dir => (dir === '.' ? '' : dir)).sort((a, b) => a.length - b.length)])]
    .map(dir => join(dir, 'node_modules')).filter(file => existsSync(join(work.target, file)));
}

async function copyModules(work, file, places, signal) {
  const to = regularPath(work.root, file);
  if (work.dependencies?.includes(file) || !existsSync(dirname(to))) return;
  if (existsSync(to)) {
    if (work.copying !== file) return; // installed in the copy itself, for this work
    await rm(to, { recursive: true });
  }
  checkpoint(work, work.phase, { copying: file });
  // 1. The packages. The folder can itself be a link, for example to the one of another worktree.
  const from = realpathSync(join(work.target, file));
  const links = [];
  const broken = [];
  await cp(from, to, {
    recursive: true, mode: constants.COPYFILE_FICLONE, force: false, errorOnExist: true, verbatimSymlinks: true,
    filter(source) {
      signal?.throwIfAborted();
      if (!isLink(source)) return true;
      const text = readlinkSync(source);
      const dest = resolve(dirname(source), text);
      let real;
      try { real = realpathSync(source); } catch { broken.push(source); return false; }
      if (!isAbsolute(text) && contains(from, dest) && contains(from, real)) return true;
      links.push({ source, place: join(to, relative(from, source)), dest, real });
      return false;
    },
  });
  // 2. The links that lead out of the folder.
  const linked = [];
  for (const link of links) if (!await linkInside(work, link, { from, to, places })) linked.push(linkOutside(work, link));
  if (broken.length) console.warn('[build] WARNING: ' + broken.length + ' links in ' + file + ' lead to nothing and were left out: ' + broken.slice(0, 3).map(path => relative(from, path)).join(', '));
  if (linked.length) console.log('[build] ' + linked.length + ' packages in ' + file + ' are linked from other folders. The build can read those folders and not change them.');
  checkpoint(work, work.phase, { dependencies: [...work.dependencies ?? [], file], copying: null, linked: [...new Set([...work.linked ?? [], ...linked])] });
}

/** A link to a place of the project leads to the same place of the copy. False when it leads elsewhere. */
async function linkInside(work, { source, place, dest, real }, { from, to, places }) {
  const twinOf = path => (contains(from, path) ? join(to, relative(from, path)) : contains(work.target, path) ? join(work.root, relative(work.target, path)) : null);
  const twin = twinOf(dest);
  if (!twin || !twinOf(real)) return false;
  const later = [to, ...places.map(file => join(work.root, file))].some(folder => contains(folder, twin));
  if (!later && !existsSync(twin)) await copyIgnored(work, relative(work.target, dest), source);
  if (!later && !contains(work.root, realpathSync(twin))) throw new Error('The dependency link ' + source + ' leads out of the project copy. Install that package instead of the link and start again.');
  mkdirSync(dirname(place), { recursive: true });
  symlinkSync(relative(dirname(place), twin) || '.', place);
  return true;
}

// A package that Git ignores, for example a generated client. One that is merely not committed would end up in the result.
async function copyIgnored(work, file, source) {
  const refuse = () => new Error('The dependency link ' + source + ' leads to ' + file + ', which is not committed. Commit it, or let Git ignore it when it is generated, and start again.');
  if (/^\.env(?:\.|$)/.test(basename(file))) throw refuse();
  const twin = regularPath(work.root, file);
  await cp(regularPath(work.target, file), twin, { recursive: true, mode: constants.COPYFILE_FICLONE, verbatimSymlinks: true,
    filter: path => !isLink(path) && !/^(?:\.git|node_modules|\.env(?:\..*)?)$/.test(basename(path)) });
  if (!paths(work.root, 'ls-files', '-o', '--exclude-standard', '-z', '--', file).length) return;
  await rm(twin, { recursive: true });
  throw refuse();
}

/** The link stays, so that the package finds its own packages. Returns the folder that has to be closed for writing. */
function linkOutside(work, { source, place, real }) {
  const folder = lstatSync(real).isDirectory() ? real : dirname(real);
  if (contains(folder, work.root) || contains(folder, work.target)) {
    throw new Error('The dependency link ' + source + ' leads to ' + real + ', a folder with much more than one package, and Compose cannot close it for writing. Install that package instead of the link and start again.');
  }
  mkdirSync(dirname(place), { recursive: true });
  symlinkSync(real, place);
  return folder;
}
