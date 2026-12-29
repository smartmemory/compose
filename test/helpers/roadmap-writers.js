// A build can rewrite the project roadmap. Keep the list of production
// callers reviewable, including local aliases and direct file replacements.
import { parseAst } from 'vite';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const renderers = new Set(['replaceRoadmap', 'writeRoadmap', 'renderRoadmap', 'writeRoadmapIfUnchanged']);
const writes = /^(?:(?:writeFile|appendFile|copyFile|rename|cp|truncate|open|unlink|rm|symlink|link)(?:Sync)?|createWriteStream|replaceFile|atomicWrite|writeDocument|writeAtomic|write)$/;
const destination = /^(?:rename|cp|copyFile|link|symlink)(?:Sync)?$/;
const pathName = /^(?:roadmapPath|roadmapFile|roadmap|resolveRoadmapPath)$/i;
const children = node => Object.values(node).flatMap(child => Array.isArray(child) ? child : [child])
  .filter(child => child && typeof child.type === 'string');
const name = node => node?.name ?? node?.value ?? node?.property?.name ?? node?.property?.value;

// Collect the enclosing function and the file names visible at each call.
function inventory(text) {
  const declarations = [], calls = [];
  const aliases = new Map();
  function visit(node, owner, scope) {
    if (node.type === 'BlockStatement' || /Function(?:Declaration|Expression)$/.test(node.type))
      scope = { paths: new Set(), parent: scope };
    if (node.type === 'ImportSpecifier') aliases.set(name(node.local), name(node.imported));
    if (node.type === 'MethodDefinition' || node.type === 'Property' && node.method) owner = name(node.key);
    if (node.type === 'FunctionDeclaration') owner = name(node.id);
    if (node.type === 'VariableDeclarator' || node.type === 'AssignmentExpression') {
      const lhs = node.id ?? node.left, rhs = node.init ?? node.right;
      if (lhs.type === 'ObjectPattern') {
        for (const field of lhs.properties) if (field.key) aliases.set(name(field.value), name(field.key));
      } else if (name(lhs) && rhs) {
        if (/FunctionExpression$/.test(rhs.type)) owner = name(lhs);
        else declarations.push([name(lhs), rhs, scope]);
      }
    }
    if (node.type === 'CallExpression') calls.push([node, owner, scope]);
    for (const child of children(node)) visit(child, owner, scope);
  }
  visit(parseAst(text), 'module', { paths: new Set() });
  return { aliases, declarations, calls };
}

// Follow simple assignments to paths and aliases for imports and file writers.
function resolveCalls({ aliases, declarations }) {
  const canonical = key => aliases.get(key) ?? key;
  const pointsToRoadmap = (node, scope) => {
    const key = name(node);
    if (node.type === 'Literal' || node.type === 'TemplateElement')
      return /(?:^|[/\\])ROADMAP\.md$/i.test(node.value?.cooked ?? node.value);
    if (pathName.test(canonical(key))) return true;
    for (let level = scope; level; level = level.parent) if (level.paths.has(key)) return true;
    if (node.type === 'CallExpression' && !/^(?:resolveRoadmapPath|resolve|join|realpath|realpathSync|normalize|URL)$/i.test(canonical(name(node.callee))))
      return false;
    return children(node).some(child => pointsToRoadmap(child, scope));
  };
  // A path may be assigned indirectly or referenced by a nested function.
  let changed = true;
  while (changed) {
    changed = false;
    for (const [key, value, scope] of declarations) {
      const target = canonical(name(value));
      if (!aliases.has(key) && (renderers.has(target) || writes.test(target))) {
        aliases.set(key, target);
        changed = true;
      }
      if (!scope.paths.has(key) && pointsToRoadmap(value, scope)) {
        scope.paths.add(key);
        changed = true;
      }
    }
  }
  return { canonical, pointsToRoadmap };
}

export function writerSites(path, text) {
  if (!/roadmap/i.test(text)) return [];
  const file = inventory(text);
  const { canonical, pointsToRoadmap } = resolveCalls(file);
  const sites = [];
  for (const [call, owner, scope] of file.calls) {
    const tool = canonical(name(call.callee));
    const dest = call.arguments[destination.test(tool) ? 1 : 0];
    if (/^open(?:Sync)?$/.test(tool) && (call.arguments.length < 2 || call.arguments[1].value === 'r')) continue;
    if (renderers.has(tool) || writes.test(tool) && dest && pointsToRoadmap(dest, scope))
      sites.push(path + ' / ' + owner + ' / ' + tool);
  }
  return sites;
}

export function writerInventory(root) {
  const sites = [];
  for (const dir of ['bin', 'lib', 'server', 'scripts']) {
    for (const file of readdirSync(join(root, dir), { recursive: true })) {
      if (!/\.[cm]?js$/.test(file) || file.split('/').includes('node_modules')) continue;
      const path = join(dir, file);
      sites.push(...writerSites(path, readFileSync(join(root, path), 'utf8')));
    }
  }
  return sites.sort();
}
