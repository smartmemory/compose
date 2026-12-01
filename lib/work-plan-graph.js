/**
 * lib/work-plan-graph.js — the step graph rules of the plan record (COMP-PLAN-RECORD-BUILD-1): the candidate check every
 * write door runs before it appends (size, duplicate names, unknown or self dependency, note on a non-dependency, cycle),
 * the cycle search and the dependency order. Pure functions over step lists; no file access. All walks are iterative, so
 * a deep chain never overflows the stack.
 *
 * MAX_STEPS: default by COMP-PLAN-RECORD-BUILD-1 fix round 1, not owner-set. Measured 2026-12-01: the largest `## DAG`
 * table in smart-memory-ops units/ is 244 rows (OPS-LANE-MAIN-OVERDUE-1/dag.md; plan_dag.py import over units/,
 * units/COMP-PLAN-RECORD-BUILD-1/local-run/fix-r1/m4-import.out); 1000 is ~4x that. The contract carries the same number
 * as `maxItems` on create/import steps (test: 'the contract bound on steps is MAX_STEPS').
 */

// ---------------------------------------------------------------- 1. constants

export const MAX_STEPS = 1000;

// ---------------------------------------------------------------- 2. cycle

/** A cycle as a list of names ending where it started, or []. Searched from `first` names before the rest (plan_dag._cycle). */
export function findCycle(steps, first = []) {
  const byName = new Map(steps.map((s) => [s.step, s]));
  const colour = new Map();
  const visit = (root) => {
    const path = [root];
    const stack = [byName.get(root).depends_on[Symbol.iterator]()];
    colour.set(root, 1);
    while (stack.length) {
      const it = stack[stack.length - 1];
      let pushed = false;
      for (let n = it.next(); !n.done; n = it.next()) {
        const dep = n.value;
        if (!byName.has(dep)) continue;
        if (colour.get(dep) === 1) return [...path.slice(path.indexOf(dep)), dep];
        if (!colour.has(dep)) {
          colour.set(dep, 1);
          path.push(dep);
          stack.push(byName.get(dep).depends_on[Symbol.iterator]());
          pushed = true;
          break;
        }
      }
      if (!pushed) {
        colour.set(path.pop(), 2);
        stack.pop();
      }
    }
    return [];
  };
  for (const name of [...first, ...byName.keys()]) {
    if (byName.has(name) && !colour.has(name)) {
      const found = visit(name);
      if (found.length) return found;
    }
  }
  return [];
}

// ---------------------------------------------------------------- 3. candidate check (every write door)

/** Names that occur more than once, in first-seen order. */
function duplicates(steps) {
  const seen = new Set();
  const dup = new Set();
  for (const s of steps) (seen.has(s.step) ? dup : seen).add(s.step);
  return [...dup];
}

/** Problems that refuse a candidate step list: too many steps, a duplicate name, an unknown or self dependency, a note on a
 * non-dependency, a cycle. Size and duplicates are checked first; the graph rules only run on a list of unique names. */
export function candidateProblems(steps, first = []) {
  if (steps.length > MAX_STEPS) return [`plan would have ${steps.length} steps, more than the ${MAX_STEPS} a plan holds`];
  const dup = duplicates(steps);
  if (dup.length) return dup.map((n) => `duplicate step \`${n}\``);
  const names = new Set(steps.map((s) => s.step));
  const out = [];
  for (const s of steps) {
    for (const d of s.depends_on) {
      if (d === s.step) out.push(`step \`${s.step}\` depends on itself`);
      else if (!names.has(d)) out.push(`step \`${s.step}\`: unknown dependency \`${d}\``);
    }
    for (const k of Object.keys(s.depends_on_notes || {})) {
      if (!s.depends_on.includes(k)) out.push(`step \`${s.step}\`: note for \`${k}\`, which is not a dependency`);
    }
  }
  if (!out.length) {
    const cyc = findCycle(steps, first);
    if (cyc.length) out.push(`cycle: ${cyc.join(' -> ')}`);
  }
  return out;
}

// ---------------------------------------------------------------- 4. dependency order

/** Dependency order: level (0 = no dependencies, else 1 + deepest dependency), then table order. Iterative (Kahn): each step
 * is levelled once all its known dependencies are; a step left on a loop (never stored, the write check refuses loops) is 0. */
export function dependencyOrder(steps) {
  const byName = new Map(steps.map((s) => [s.step, s]));
  const deps = new Map([...byName].map(([n, s]) => [n, [...new Set(s.depends_on.filter((d) => byName.has(d) && d !== n))]]));
  const users = new Map([...byName.keys()].map((n) => [n, []]));
  const open = new Map();
  for (const [n, ds] of deps) {
    open.set(n, ds.length);
    for (const d of ds) users.get(d).push(n);
  }
  const level = new Map();
  const queue = [...byName.keys()].filter((n) => open.get(n) === 0);
  for (let i = 0; i < queue.length; i++) {
    const n = queue[i];
    level.set(n, deps.get(n).reduce((m, d) => Math.max(m, level.get(d) + 1), 0));
    for (const u of users.get(n)) {
      open.set(u, open.get(u) - 1);
      if (open.get(u) === 0) queue.push(u);
    }
  }
  return steps.map((s, i) => ({ n: s.step, l: level.get(s.step) ?? 0, i })).sort((a, b) => a.l - b.l || a.i - b.i).map((x) => x.n);
}
