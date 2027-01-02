import { fileVersion } from './file-version.js';
// A single optional workspace manifest binds existing feature files to their home projects.
// Never scan arbitrary workspace roots or resolve project locations from client parameters.
import { lstatSync, readdirSync, realpathSync } from 'node:fs';
import { join, relative } from 'node:path';
import { membership } from '../roadmap-portfolio.js';
import { portfolioIndex, qualified, recordFaultText } from '../roadmap-model.js';

/**
 * `broken` (a Set) is what a read for the page passes: a record that does not fit is then named and the rest is shown. Without it, as every write reads, it is refused.
 * `showAbsent`: a listed project whose records folder does not exist is named as absent and the others are shown. Every start and write reads without it and is refused. Only the checks that refuse a start (release hold, dropped item) read with it, to still see the reason.
 */
export function portfolioCatalog(root, workspace, io, broken, showAbsent = false) {
  const configPath = join(root, '.compose', 'roadmap-portfolio.json');
  try {
    lstatSync(configPath);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  root = realpathSync(root);
  const raw = io.read(root, configPath, 1024 * 1024);
  const config = JSON.parse(raw);
  const { products, projects } = membership(config);
  const recordVersions = new Map(),
    locations = new Map(),
    directories = new Set(),
    absent = new Set(),
    plans = [];
  for (const scope of projects.values()) {
    const product = products.get(scope.product);
    const gap = showAbsent && firstGap(root, [product.root, scope.records]);
    if (gap) {
      recordVersions.set(gap, null); // The folder that appears there ends this reading.
      absent.add(scope.id);
      plans.push({ workspace, project: scope.id, items: [] });
      continue;
    }
    const home = inside(root, product.root);
    for (const resource of scope.resources) inside(home, resource.path, resource.kind);
    const directory = inside(home, scope.records);
    const key = directory.toLowerCase();
    if (directories.has(key)) throw new Error('Shared record directory: ' + scope.id);
    directories.add(key);
    const items = readItems(root, directory, scope.id, locations, recordVersions, io);
    plans.push({ workspace, project: scope.id, items });
  }
  // A broken link must not hide the roadmap from a reader. A write never adds one (checkChange).
  const faults = new Map();
  const index = portfolioIndex(workspace, config, plans, faults, broken);
  const features = plans.flatMap(({ project, items }) =>
    items.map((item) => ({
      ...projectItem(index, project, item, locations.get(qualified(project, item.code)), faults.get(qualified(project, item.code))),
      ...(broken?.has(qualified(project, item.code)) && { title: String(item.title || item.description || item.code), invalidRecord: true, recordFault: recordFaultText(item) }),
    })),
  );
  const blocks = [...projects.values()].map(({ id, name, product }) => ({
    id,
    title: products.get(product).name + (name === products.get(product).name ? '' : ' / ' + name),
    level: 'block',
  }));
  if (io.read(root, configPath, 1024 * 1024) !== raw) throw new Error('Portfolio changed');
  return {
    config,
    ...(config.enrollment ? { enrollment: config.enrollment } : {}),
    plans,
    blocks,
    features,
    locations,
    recordVersions,
    execution: config.execution,
    portfolio: {
      products: [...products.values()],
      projects: [...projects.values()].map((p) => (absent.has(p.id) ? { ...p, absent: true } : p)),
    },
    ...(absent.size && { absent: [...absent].map((id) => ({ id, reason: NO_RECORDS_FOLDER })) }),
  };
}

const NO_RECORDS_FOLDER = 'This project is listed, but its roadmap folder does not exist. Nothing of it was counted.';

/** The first folder of the path that is not there, or null. Anything else in the way (a link, a file, no access) is for inside() to refuse. */
export function firstGap(root, paths) {
  let at = root;
  for (const part of paths.flatMap((path) => (path === '.' ? [] : path.split('/')))) {
    at = join(at, part);
    const stat = lstatSync(at, { throwIfNoEntry: false });
    if (!stat) return at;
    if (!stat.isDirectory()) return null;
  }
  return null;
}

// Require physical files or directories in the declared scope, including every intermediate segment.
export function inside(root, path, kind = 'folder') {
  const target = join(root, path);
  if (realpathSync(target) !== target) throw new Error('Invalid resource location: ' + path);
  const stat = lstatSync(target);
  if (kind === 'file' ? !stat.isFile() : !stat.isDirectory()) throw new Error('Resource type mismatch: ' + path);
  return target;
}

// A file system with coarse times can give two writes one stamp, so a file this fresh is read again.
export const SETTLED_MS = 1000;
const changedAt = (stamp) => (stamp ? Number(stamp.split(':')[2]) / 1e6 : 0);
/** Every one of these files was last changed before `since`. */
export const settled = (stamps, since) => stamps.every((stamp) => changedAt(stamp) < since);

/** One record from the last reading while its files carry the same stamps, otherwise from disk. One with a fresh file is not kept. */
function keptOrRead(memory, file, stamps, read) {
  const last = memory?.last.get(file);
  const record = last && stamps.every((stamp, i) => stamp === last.stamps[i]) ? last : { stamps, ...read() };
  if (memory && settled(stamps, memory.since)) memory.next.set(file, record);
  return record;
}

function readRecord(root, directory, name, { read, manifest, digest }) {
  const text = read(root, join(directory, name, 'feature.json'), 1024 * 1024);
  const item = JSON.parse(text);
  if (item.code !== name) throw new Error('Record folder mismatch');
  const files = manifest(directory, item.code);
  if (files['feature.json'] !== digest(text)) throw new Error('Record changed');
  // Keep the status-independent input stamp off the public feature projection.
  const { status, ...inputs } = item;
  return { item, files, inputDigest: digest(JSON.stringify(inputs)) };
}

function readItems(root, directory, project, locations, recordVersions, io) {
  recordVersions.set(directory, fileVersion(directory));
  const items = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) throw new Error('Invalid record location');
    if (!entry.isDirectory()) continue;
    const file = join(directory, entry.name, 'feature.json');
    const stamp = fileVersion(file);
    recordVersions.set(file, stamp);
    const plan = join(directory, entry.name, 'plan.md');
    recordVersions.set(plan, fileVersion(plan));
    if (!stamp) continue; // A documentation-only folder may later acquire a record.
    const { item, files, inputDigest } = keptOrRead(io.memory, file, [stamp, recordVersions.get(plan)], () => readRecord(root, directory, entry.name, io));
    locations.set(qualified(project, item.code), { file, files, inputDigest, source: { file: relative(root, file) } });
    items.push(item);
  }
  return items;
}

function projectItem(index, project, item, location, faults) {
  const id = qualified(project, item.code);
  return {
    id,
    project,
    product: index.projects.get(project).product,
    code: item.code,
    parent: project,
    level: 'feature',
    itemLevel: item.level,
    itemParent: item.parent && qualified(project, item.parent),
    aliases: item.aliases?.map((name) => qualified(project, name)),
    status: item.status,
    ...(faults && { linkFaults: faults }),
    title: item.description,
    priority: item.priority,
    ...(item.planningFactors && { planningFactors: item.planningFactors }),
    class: item.class,
    repositories: item.repositories,
    supersededBy: item.supersededBy,
    commitment: item.commitment ?? 'backlog',
    promotedFrom: item.promotedFrom,
    ...(item.filing && /^bug\b/i.test(item.filing.kind ?? '') ? { bug: true } : {}),
    depends_on: index.prerequisites(id),
    suggestions: index.suggestions(id),
    build_requirements: item.build_requirements ?? [],
    dependencySource: 'feature.json',
    source: location.source,
    files: location.files,
  };
}
