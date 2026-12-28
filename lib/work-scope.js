// Read-only scope snapshot. Rebuild from the trusted Compose host before a
// decision. Only configured project and module directories establish boundaries.
// Catalogs, lane routing, workspace markers and Git roots never add a project match.

// === 1. IMPORTS ===
import { realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { expandHome, readComposeConfig, readProject, readProjectRoots } from '../server/project-model.js';
import { deriveId } from './discover-workspaces.js';
import { resolveFeaturesPathFromConfig } from './project-paths.js';

// === 2. TYPES & CONSTANTS ===
const unresolved = reason => ({ status: 'unresolved', reason });
const conflict = reason => ({ status: 'conflict', reason });
const validName = value => typeof value === 'string' && value.trim() && value.trim() !== 'unknown';

// === 3. PUBLIC API ===
/**
 * Read {hostRoot, configured, entries, blocked, errors}. Entries have
 * {project, module, root, featuresPath, conflict}. Module is null at project
 * level. Only entries without conflicts may supply a project match. A missing catalog
 * is null. External catalogs are permitted but do not extend the work boundary.
 */
export function buildWorkScope(hostRoot) {
  const host = directory(hostRoot);
  const scope = { hostRoot: host, configured: false, entries: [], blocked: [], errors: [] };
  if (!host) {
    scope.errors.push('host directory unavailable');
    return scope;
  }
  // 1. Distinguish absent configuration from a broken or deliberately empty discovery list.
  const { roots, error } = readProjectRoots(host);
  if (error) {
    scope.errors.push(error);
    return scope;
  }
  scope.configured = roots !== null;
  // 2. Read each project independently. Lane claims have no bearing on folder registration.
  for (const configured of roots ?? [host]) {
    const root = directory(resolve(host, expandHome(configured)));
    if (!root) scope.errors.push('project root unavailable: ' + configured);
    else addProject(scope, root);
  }
  // 3. Mark every claimant, including the first, regardless of discovery order.
  const projects = scope.entries.filter(entry => entry.module === null);
  const duplicates = repeated(projects.map(entry => entry.project));
  const rootsInUse = repeated(scope.entries.map(entry => entry.root));
  for (const entry of scope.entries) {
    if (duplicates.has(entry.project)) entry.conflict = 'duplicate project name: ' + entry.project;
    if (rootsInUse.has(entry.root)) entry.conflict = 'multiple registrations for root: ' + entry.root;
    if (entry.conflict) scope.errors.push(entry.conflict);
  }
  scope.errors = [...new Set(scope.errors)];
  return scope;
}

/**
 * Resolve an existing absolute folder. Supplied project and module are assertions,
 * never routing instructions. relativePath starts at the most specific owning
 * directory. Unusable nested roots mask their enclosing projects.
 */
export function resolveWorkScope(scope, { folder, project, module } = {}) {
  const path = directory(folder);
  if (!path) return unresolved('an existing absolute work folder is required');
  const matches = [...scope.entries, ...scope.blocked].filter(entry => inside(path, entry.root));
  const match = matches.sort((a, b) => b.root.length - a.root.length)[0];
  if (!match) return unresolved('folder is outside configured projects and modules');
  if (match.reason) return unresolved(match.reason);
  if (match.conflict) return conflict(match.conflict);
  if (project != null && project !== match.project) return conflict('declared project disagrees with folder registration');
  if (module != null && module !== match.module) return conflict('declared module disagrees with folder registration');

  // An undeclared nested project is a boundary, not permission to register it.
  for (let dir = path; dir !== match.root; dir = dirname(dir)) {
    const { config, error } = readComposeConfig(dir);
    if (error) return unresolved('unreadable nested project configuration');
    if (config?.project?.name != null && config.project.name !== match.project) {
      return conflict('unregistered nested project disagrees with folder registration');
    }
  }
  return { status: 'resolved', project: match.project, module: match.module, relativePath: relative(match.root, path) || '.' };
}

// === 4. INTERNAL HELPERS ===
// Use project-model's realpath and module normalization. Its fallback basename is
// a display label in fleet mode. A missing project.name cannot authorize work.
function addProject(scope, root) {
  const { config, error } = readComposeConfig(root);
  const block = config?.project;
  const explicit = block?.name;
  const malformed = block != null && (typeof block !== 'object' || Array.isArray(block));
  if (error || malformed || ((scope.configured || explicit != null) && !validName(explicit))) {
    const reason = error || 'missing or invalid project.name: ' + root;
    scope.errors.push(reason);
    scope.blocked.push({ root, reason });
    return;
  }
  const model = readProject(root);
  const project = explicit == null ? deriveId({ root }).id : model.name;
  const modules = block?.modules ?? [];
  const invalid = moduleErrors(modules);
  const problem = invalid || (!validName(project) ? 'invalid project identity' : null);
  addEntry(scope, project, null, root, problem);
  for (const module of model.modules) {
    const path = directory(module.realpath);
    if (!path) {
      scope.errors.push(module.error || 'module directory unavailable: ' + module.name);
      continue;
    }
    addEntry(scope, project, module.name, path, problem);
  }
}

// A duplicate name is dropped by the display model. Block inheritance by its
// containing project so the omitted module cannot be misclassified as unowned.
function moduleErrors(modules) {
  if (!Array.isArray(modules) || modules.some(m => !validName(m?.name) || typeof m.path !== 'string' || !m.path.trim())) {
    return 'invalid project module declarations';
  }
  if (repeated(modules.map(m => m.name.trim())).size) return 'duplicate module name';
  return null;
}

// Per-member features paths use Compose's existing external-path semantics.
function addEntry(scope, project, module, root, problem) {
  const { config, error } = readComposeConfig(root);
  const disagreement = module !== null && config?.project?.name != null && config.project.name !== project;
  const issue = problem || error || (disagreement ? 'module declares a different project: ' + root : null);
  const featuresPath = issue ? null : directory(resolveFeaturesPathFromConfig(root, config));
  scope.entries.push({ project, module, root, featuresPath, conflict: issue });
}

// Never use a string-prefix test for path containment.
function inside(child, parent) {
  const path = relative(parent, child);
  return !isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep);
}

// Missing paths, files and broken links cannot establish a project boundary.
function directory(value) {
  if (typeof value !== 'string' || !isAbsolute(expandHome(value))) return null;
  try {
    // Native resolution follows a symlink before processing a subsequent "..".
    const real = realpathSync.native(value.startsWith('~/') ? expandHome('~') + value.slice(1) : expandHome(value));
    return statSync(real).isDirectory() ? real : null;
  } catch {
    return null;
  }
}

function repeated(values) {
  const seen = new Set();
  const duplicates = new Set();
  for (const value of values) {
    if (seen.has(value)) duplicates.add(value);
    seen.add(value);
  }
  return duplicates;
}
