// A workspace authorizes one set of products. Paths describe membership, never item identity.
import { fileURLToPath } from 'node:url';
import { loadSchema } from '../server/schema-validator.js';

const { schema, ajv } = loadSchema(
  fileURLToPath(new URL('../contracts/roadmap-portfolio.schema.json', import.meta.url)),
);
const validate = ajv.getSchema(schema.$id);

// Resolve defaults once. Project IDs stay unique even if membership or product labels change.
export function membership(config) {
  if (!validate(config)) throw new Error(ajv.errorsText(validate.errors));
  const products = new Map(),
    projects = new Map(),
    names = new Set();
  for (const { id, root, name = id, uses = [], projects: declared } of config.products) {
    reserve(names, 'product', id);
    const product = { id, root: relativePath(root), name, uses, projects: [] };
    products.set(id, product);
    const whole = { id, name, resources: [{ kind: 'folder', path: '.' }], records: 'docs/features' };
    for (const project of declared ?? [whole]) {
      reserve(names, 'project', project.id);
      const records = relativePath(project.records ?? 'docs/features/' + project.id);
      for (const resource of project.resources) {
        if (relativePath(resource.path) === '.' && resource.kind === 'file') throw new Error('Invalid file resource');
      }
      const scope = { ...project, name: project.name ?? project.id, product: id, records };
      projects.set(project.id, scope);
      product.projects.push(project.id);
    }
  }
  for (const { id, uses } of products.values())
    for (const target of uses)
      if (target === id || !products.has(target)) throw new Error('Invalid product relationship: ' + target);
  return { products, projects };
}

function reserve(names, kind, id) {
  const key = kind + ':' + id.toUpperCase();
  if (names.has(key)) throw new Error('Duplicate ' + kind + ': ' + id);
  names.add(key);
}

// Require portable, product-relative paths. The reader checks containment again on disk.
export function relativePath(path) {
  if (path === '.') return path;
  if (
    typeof path !== 'string' ||
    /[\\:\x00-\x1f]/.test(path) ||
    path.split('/').some((part) => !part || part === '.' || part === '..')
  )
    throw new Error('Invalid relative path: ' + path);
  return path;
}

// An exact file match or a complete directory segment can belong to multiple projects.
export function projectsForPath(registry, product, path) {
  relativePath(path);
  const owner = registry.products.get(product);
  if (!owner) throw new Error('Unknown product: ' + product);
  return owner.projects.filter((id) =>
    registry.projects
      .get(id)
      .resources.some(
        (r) => r.path === path || (r.kind !== 'file' && (r.path === '.' || path.startsWith(r.path + '/'))),
      ),
  );
}

// The native tool or workflow checks the constraint. A different stage, stale result or missing check cannot pass.
export function buildReadiness(item, stage, observations = []) {
  if (!['build', 'test', 'deploy'].includes(stage)) throw new Error('Unknown stage');
  const checks = (item.build_requirements ?? [])
    .filter((r) => r.stage === stage)
    .map((requirement) => {
      const evidence = observations.filter((o) =>
        ['product', 'project', 'stage', 'kind', 'name', 'constraint'].every((key) => o[key] === requirement[key]),
      );
      const result = evidence.length === 1 && evidence[0].fresh === true ? evidence[0].result : null;
      return { requirement, state: result === 'pass' || result === 'fail' ? result : 'unknown' };
    });
  return { checks, ready: checks.every((c) => c.state === 'pass') };
}
