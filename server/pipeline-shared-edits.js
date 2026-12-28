/** A one-flow overwrite replaces its steps. It can also edit shared
 * contracts, but should never write back an old copy of a sibling's data. */
import { sameData } from '../lib/pipeline-spec-diff.js';

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const field = (map, key) => Object.hasOwn(map, key) ? map[key] : undefined;

/** Merge independent field changes. Deletion versus edit and incompatible
 * edits to the same field need a decision. Arrays are indivisible values. */
function shared(base, mine, disk, path) {
  if (sameData(mine, base)) return disk;
  if (sameData(disk, base) || sameData(mine, disk)) return mine;
  if (record(base) && record(mine) && record(disk)) {
    const result = Object.create(null);
    for (const key of new Set([...Object.keys(disk), ...Object.keys(mine)])) {
      const value = shared(field(base, key), field(mine, key), field(disk, key), path + '.' + key);
      if (value !== undefined) result[key] = value;
    }
    return result;
  }
  throw new Error('Both copies changed ' + path + '. Nothing was saved. Compare this field with the file before trying again.');
}

export function mergeSharedEdits(model, flowName, original, disk) {
  if (!record(model.contracts)) return model;
  const contracts = shared(original.contracts ?? {}, model.contracts, disk.contracts ?? {}, 'contracts');
  // A contract rename can change outputs outside the selected steps. Only
  // propagate a reference the editor actually changed from its saved copy.
  const doc = { ...model._doc };
  function output(local, base, current, path) {
    if (local?.output === undefined) return local;
    return { ...local, output: shared(base?.output, local.output, current?.output, path + '.output') };
  }
  for (const section of ['flows', 'functions']) {
    if (!doc[section]) continue;
    doc[section] = { ...doc[section] };
    for (const [name, local] of Object.entries(doc[section])) {
      doc[section][name] = output(local, original[section]?.[name], disk[section]?.[name], section + '.' + name);
    }
  }
  if (doc.workflow) doc.workflow = output(doc.workflow, original.workflow, disk.workflow, 'workflow');
  const flows = model.flows.map(flow => {
    if (flow.name === flowName || !Array.isArray(flow.steps)) return flow;
    const byId = spec => new Map((spec.flows?.[flow.name]?.steps ?? []).map(step => [step.id, step]));
    const base = byId(original), current = byId(disk);
    return { ...flow, steps: flow.steps.map(step => {
      if (step.output_contract === undefined) return step;
      const key = step._renamedFrom ?? step.id;
      const ref = shared(base.get(key)?.output_contract, step.output_contract, current.get(key)?.output_contract,
        'flows.' + flow.name + '.' + key + '.output_contract');
      return { ...step, output_contract: ref };
    }) };
  });
  return { ...model, contracts, flows, _doc: doc };
}
