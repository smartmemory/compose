// Read actual resources before conversion. A file's home comes from its registered directory, never its lane or prefix.
import { lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { membership } from './roadmap-portfolio.js';
import { guardedFile } from './roadmap-entry-read.js';
import { qualified } from './roadmap-model.js';

// Report partial inventories explicitly. An inventory is never an activation manifest or a write grant.
export function inventory(root, config) {
  root = realpathSync(root);
  const { products, projects } = membership(config);
  const rows = [],
    faults = [],
    claimed = new Set(),
    sources = new Map();
  for (const project of projects.values()) {
    const product = products.get(project.product);
    const home = join(root, product.root);
    const directory = join(home, project.records);
    const row = { product: product.id, project: project.id, resources: [], records: [], docsOnly: [] };
    rows.push(row);
    for (const resource of project.resources) {
      try {
        const path = join(home, resource.path);
        verify(path, resource.kind);
        row.resources.push({ ...resource, git: resource.kind === 'file' ? false : isRepo(path) });
      } catch (error) {
        faults.push({ project: project.id, resource: resource.path, reason: error.code ?? error.message });
      }
    }
    try {
      verify(directory, 'folder');
      const key = directory.toLowerCase();
      if (claimed.has(key)) throw new Error('Duplicate records directory');
      claimed.add(key);
      collect(root, directory, row, faults, sources);
    } catch (error) {
      faults.push({ project: project.id, records: project.records, reason: error.code ?? error.message });
    }
  }
  const collisions = [...sources].filter(([, ids]) => ids.length > 1).map(([code, projects]) => ({ code, projects }));
  return { products: [...products.values()], projects: rows, collisions, faults };
}

function verify(path, kind) {
  if (realpathSync(path) !== path) throw new Error('Unexpected symbolic link');
  const stat = lstatSync(path);
  if (kind === 'file' ? !stat.isFile() : !stat.isDirectory()) throw new Error('Resource type mismatch');
}

function isRepo(path) {
  try {
    const marker = lstatSync(join(path, '.git'));
    return marker.isDirectory() || marker.isFile();
  } catch (err) {
    if (err.code === 'ENOENT') return false;
    throw err;
  }
}

function collect(root, directory, row, faults, sources) {
  for (const folder of readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const file = join(directory, folder.name, 'feature.json');
    if (folder.isSymbolicLink()) {
      faults.push({ project: row.project, folder: folder.name, reason: 'Symbolic link' });
      continue;
    }
    if (!folder.isDirectory()) continue;
    try {
      try {
        lstatSync(file);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        row.docsOnly.push(folder.name);
        continue;
      }
      const path = guardedFile(file, root);
      if (lstatSync(path).size > 1024 * 1024) throw new Error('Record too large');
      const bytes = readFileSync(path);
      const { code, status, level } = JSON.parse(bytes);
      if (code !== folder.name || typeof status !== 'string') throw new Error('Identity or status mismatch');
      row.records.push({
        id: qualified(row.project, code),
        code,
        status,
        level: level ?? null,
        file: relative(root, path),
        revision: createHash('sha256').update(bytes).digest('hex'),
      });
      const key = code.toUpperCase();
      if (!sources.has(key)) sources.set(key, []);
      sources.get(key).push(row.project);
    } catch (error) {
      faults.push({
        project: row.project,
        folder: folder.name,
        reason: error instanceof SyntaxError ? 'Invalid JSON' : (error.code ?? error.message),
      });
    }
  }
}
