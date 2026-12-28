/**
 * roadmap-records.js — load a roadmap in the record shape (COMP-ROADMAP-TEST-SLICE-1).
 *
 * A records file is `{ records: [...] }`, each record valid against
 * contracts/roadmap-record.schema.json. The loader validates every record,
 * then the tree: ids unique within a level, every feature under a known
 * block, every task under a known feature. Any error throws with the full
 * list; nothing is dropped silently.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv from 'ajv';

// 1. Contract
const SCHEMA_PATH = join(dirname(fileURLToPath(import.meta.url)), '..', 'contracts', 'roadmap-record.schema.json');
let validator = null;

function recordValidator() {
  if (!validator) {
    const ajv = new Ajv({ strict: false, allErrors: true });
    validator = ajv.compile(JSON.parse(readFileSync(SCHEMA_PATH, 'utf8')));
  }
  return validator;
}

// 2. Checks
/** Errors (strings) for records that fail the contract. */
export function validateRecords(records) {
  const check = recordValidator();
  const errors = [];
  records.forEach((r, i) => {
    if (!check(r)) {
      const where = `${r?.level ?? '?'} ${r?.id ?? `#${i}`}`;
      for (const e of check.errors) errors.push(`${where}: ${e.instancePath || '/'} ${e.message}`);
    }
  });
  return errors;
}

/** Errors for duplicate ids within a level and for parents that do not exist. */
export function checkTree(records) {
  const errors = [];
  const byLevel = { block: new Map(), feature: new Map(), task: new Map() };
  for (const r of records) {
    const m = byLevel[r.level];
    if (!m) continue;
    if (m.has(r.id)) errors.push(`duplicate ${r.level} id ${r.id}`);
    else m.set(r.id, r);
  }
  for (const r of records) {
    if (r.level === 'feature' && !byLevel.block.has(r.parent)) errors.push(`orphan feature ${r.id}: no block ${r.parent}`);
    if (r.level === 'task' && !byLevel.feature.has(r.parent)) errors.push(`orphan task ${r.id}: no feature ${r.parent}`);
  }
  return errors;
}

// 3. Tree
/** Nest records: blocks -> features -> tasks, in file order. Assumes checkTree passed. */
export function buildTree(records) {
  const blocks = records.filter((r) => r.level === 'block').map((b) => ({ ...b, features: [] }));
  const blockById = new Map(blocks.map((b) => [b.id, b]));
  const featById = new Map();
  for (const r of records) {
    if (r.level !== 'feature') continue;
    const f = { ...r, tasks: [] };
    featById.set(f.id, f);
    blockById.get(f.parent).features.push(f);
  }
  for (const r of records) if (r.level === 'task') featById.get(r.parent).tasks.push({ ...r });
  return { blocks };
}

// 4. Public API
/**
 * Load and validate a records file.
 * @param {string} path JSON file with a `records` array
 * @returns {{ meta: object, records: object[], tree: { blocks: object[] } }}
 */
export function loadRoadmapRecords(path) {
  const data = JSON.parse(readFileSync(path, 'utf8'));
  if (!data || !Array.isArray(data.records)) throw new Error(`roadmap records: ${path} has no records array`);
  const errors = [...validateRecords(data.records), ...checkTree(data.records)];
  if (errors.length) {
    const err = new Error(`roadmap records: ${errors.length} error(s) in ${path}:\n  ${errors.slice(0, 50).join('\n  ')}`);
    err.errors = errors;
    throw err;
  }
  const { records, ...meta } = data;
  return { meta, records, tree: buildTree(records) };
}
