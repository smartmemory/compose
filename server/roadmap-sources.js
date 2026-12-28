// Local server configuration only. A Portfolio source never becomes a
// workspace binding, a switch destination or a writable lifecycle store.
import { realpathSync, statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { deriveId } from '../lib/discover-workspaces.js';

function identify(path) {
  if (typeof path !== 'string' || !isAbsolute(path)) throw Error('Expected an absolute directory');
  const physical = realpathSync(path);
  const stat = statSync(physical, { bigint: true });
  if (!stat.isDirectory()) throw Error('Expected a directory');
  return { physical, id: deriveId({ root: physical }).id, dev: stat.dev, ino: stat.ino };
}

export function portfolioSources(runtime, raw) {
  const paths = raw === undefined ? [] : JSON.parse(raw);
  if (!Array.isArray(paths) || paths.length > 63) throw Error('Expected up to 63 Portfolio source directories');
  const sources = paths.map(path => ({ path, ...identify(path) }));
  const comparisonBindings = () => {
    const extras = new Map();
    const unavailable = new Set();
    for (const source of sources) {
      try {
        const { physical, id, dev, ino } = identify(source.path);
        if (physical !== source.physical || dev !== source.dev || ino !== source.ino || id !== source.id) {
          unavailable.add(source.id);
          continue;
        }
        extras.set(physical, { physical, id, alias: id, portfolioOnly: true });
      } catch { unavailable.add(source.id); }
    }
    // A stale declaration must never silently redirect to another workspace with the same ID.
    return runtime.comparisonBindings(extras).filter(item => !unavailable.has(item.id));
  };
  return {
    comparisonBindings,
    resolveKnownWorkspace: id => comparisonBindings().find(item => item.id === id),
  };
}
