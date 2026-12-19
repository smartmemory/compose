// One feature directory per request. Never take a root from the browser.
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import { resolveFeaturesPathFromConfig } from '../lib/project-paths.js';
import { checkEntryId, EntryReadError, guardedFile, looksSealed } from '../lib/roadmap-entry-read.js';
import { fileVersion } from '../lib/roadmap-reader/file-version.js';

function folder(root, config, feature) {
  const check = checkEntryId(feature);
  if (!check.ok) throw new EntryReadError(check.status, check.why);
  const base = resolveFeaturesPathFromConfig(root, config);
  const dir = join(base, feature);
  if (looksSealed(dir) || looksSealed(realpathSync(dir)) || !lstatSync(dir).isDirectory())
    throw new EntryReadError(403, 'Feature folder unavailable');
  const local = relative(root, dir);
  const external = local.startsWith('..' + sep) || isAbsolute(local);
  return { dir, prefix: (external ? feature : local.split(sep).join('/')) + '/', external };
}

// Bind the listing to this exact workspace file, including replacements with the same length.
function version(file) {
  return createHash('sha256').update(JSON.stringify([file, fileVersion(file)])).digest('hex');
}

function list({ dir, prefix }) {
  const files = [];
  const pending = [''];
  while (pending.length) {
    const parent = pending.pop();
    for (const entry of readdirSync(join(dir, parent), { withFileTypes: true })) {
      const name = parent + entry.name;
      if (looksSealed(name) || entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) pending.push(name + '/');
      else if (entry.isFile() && name.endsWith('.md')) {
        const file = guardedFile(join(dir, name), dir);
        const { size, mtime } = statSync(file);
        files.push({ path: prefix + name, revision: version(file), size, modified: mtime });
      }
    }
  }
  return files.sort((a, b) => a.path.localeCompare(b.path));
}

function read({ dir, prefix }, { path, revision }) {
  if (typeof path !== 'string' || !path.startsWith(prefix) || !path.endsWith('.md') ||
      typeof revision !== 'string' || !revision) throw new EntryReadError(400, 'Invalid document selection');
  const parts = path.slice(prefix.length).split('/');
  if (parts.some((part) => !part || part === '.' || part === '..' || part.includes('\\')))
    throw new EntryReadError(400, 'Invalid document selection');
  const file = guardedFile(join(dir, ...parts), dir);
  const changed = () => { throw new EntryReadError(409, 'Document changed. Refresh files.'); };
  if (revision !== version(file)) changed();
  if (statSync(file).size > 1024 * 1024) throw new EntryReadError(413, 'Document exceeds 1 MB');
  const content = readFileSync(file, 'utf8');
  if (revision !== version(file)) changed();
  return { path, revision, content };
}

export function featureDocuments(res, root, config, query, single) {
  const { feature } = query;
  res.set('Cache-Control', 'no-store');
  try {
    const scope = folder(root, config, feature);
    if (single) return res.json({ feature, ...read(scope, query) });
    return res.json({ feature, prefix: scope.prefix, external: scope.external, files: list(scope) });
  } catch (error) {
    if (error instanceof EntryReadError) return res.status(error.status).json({ error: error.message });
    if (error.code === 'ENOENT') return res.status(404).json({ error: 'Feature folder or document unavailable' });
    return res.status(500).json({ error: 'Cannot read feature documents' });
  }
}
