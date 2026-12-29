/**
 * build-dag.js — Build a dependency DAG from roadmap feature entries.
 *
 * Only legacy order-only tables are positional:
 * - Items within the same phase depend on the previous item (sequential chain)
 * - The first item of phase N depends on the last item of phase N-1 (cross-phase edge)
 */

/**
 * @typedef {{ code: string, deps: string[] }} DagNode
 */

/**
 * Build a DAG from roadmap entries.
 *
 * @param {import('./roadmap-parser.js').FeatureEntry[]} entries - Full ordered list from parseRoadmap()
 * @returns {DagNode[]}
 */
export function buildDag(entries, policy = 'legacy-order') {
  if (policy === 'declared') return entries.map(({ code, needs }) => ({ code, deps: [...new Set(needs)] }));
  if (policy !== 'legacy-order') throw new Error('Unknown build policy');
  if (entries.length === 0) return [];

  // Deduplicate by code — keep first occurrence only
  const seen = new Set();
  const unique = [];
  for (const entry of entries) {
    if (!seen.has(entry.code)) {
      seen.add(entry.code);
      unique.push(entry);
    }
  }

  // Group by phaseId preserving encounter order
  const phases = new Map();
  for (const entry of unique) {
    if (!phases.has(entry.phaseId)) {
      phases.set(entry.phaseId, []);
    }
    phases.get(entry.phaseId).push(entry);
  }

  // Build adjacency: code → Set<depCode>
  const deps = new Map();
  for (const entry of unique) {
    deps.set(entry.code, new Set());
  }

  let lastPhaseLastCode = null;

  for (const [, phaseEntries] of phases) {
    let prevCode = null;

    for (const entry of phaseEntries) {
      // Cross-phase edge: first item depends on last item of previous phase
      if (prevCode === null && lastPhaseLastCode !== null) {
        deps.get(entry.code).add(lastPhaseLastCode);
      }

      // Within-phase sequential chain
      if (prevCode !== null) {
        deps.get(entry.code).add(prevCode);
      }

      prevCode = entry.code;
    }

    lastPhaseLastCode = prevCode;
  }

  return unique.map(e => ({
    code: e.code,
    deps: [...deps.get(e.code)],
  }));
}

/**
 * Topological sort via Kahn's algorithm.
 * Returns feature codes in build order (dependencies first).
 *
 * @param {DagNode[]} nodes
 * @returns {string[]}
 * @throws {Error} if a cycle is detected
 */
export function topoSort(nodes) {
  // Seed all visible rows first. Seeing a prerequisite early must not move it ahead of a ready sibling.
  const inDegree = new Map(nodes.map(node => [node.code, 0]));
  const successors = new Map();

  for (const node of nodes) {
    if (!successors.has(node.code)) successors.set(node.code, []);

    for (const dep of node.deps) {
      if (!inDegree.has(dep)) inDegree.set(dep, 0);
      if (!successors.has(dep)) successors.set(dep, []);
      successors.get(dep).push(node.code);
      inDegree.set(node.code, inDegree.get(node.code) + 1);
    }
  }

  const queue = [];
  for (const [code, degree] of inDegree) {
    if (degree === 0) queue.push(code);
  }

  const order = [];
  for (let next = 0; next < queue.length; next++) {
    const code = queue[next];
    order.push(code);
    for (const succ of successors.get(code) ?? []) {
      const newDegree = inDegree.get(succ) - 1;
      inDegree.set(succ, newDegree);
      if (newDegree === 0) queue.push(succ);
    }
  }

  if (order.length !== inDegree.size) {
    // Every remaining node points at another remaining node. Walk until the first repeat.
    const remaining = new Map(nodes.filter(n => inDegree.get(n.code) > 0).map(n => [n.code, n.deps]));
    const path = new Map();
    let code = remaining.keys().next().value;
    while (!path.has(code)) {
      path.set(code, path.size);
      code = remaining.get(code).find(dep => remaining.has(dep));
    }
    const cycle = [...path.keys()].slice(path.get(code)).concat(code).join(' -> ');
    throw new Error('Cycle detected in feature dependency graph: ' + cycle);
  }

  return order;
}

/**
 * Find closed walks without recursion. Mark only members of an actual loop.
 * Other rows that lead into a loop still have their own prerequisite to explain.
 * The caller cuts marked edges for sorting only, never for eligibility.
 */
export function cycleFaults(nodes, report) {
  const edges = new Map(nodes.map(({ code, deps }) => [code, deps]));
  const faults = new Map(), done = new Set();
  for (const root of edges.keys()) {
    if (done.has(root)) continue;
    const path = new Map([[root, 0]]);
    const stack = [{ code: root, next: 0 }];
    while (stack.length) {
      const current = stack.at(-1);
      const deps = edges.get(current.code);
      if (current.next === deps.length) {
        done.add(current.code);
        path.delete(current.code);
        stack.pop();
        continue;
      }
      const dep = deps[current.next++];
      if (!edges.has(dep) || done.has(dep) || faults.has(dep)) continue;
      if (path.has(dep)) {
        const loop = stack.slice(path.get(dep)).map(item => item.code);
        const why = 'Dependency cycle: ' + [...loop, dep].join(' -> ') + '. Correct a prerequisite to break the cycle.';
        report?.([...loop, dep], why);
        for (const code of loop) faults.set(code, why);
      } else {
        path.set(dep, stack.length);
        stack.push({ code: dep, next: 0 });
      }
    }
  }
  return faults;
}
