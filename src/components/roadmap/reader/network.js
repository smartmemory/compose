// Aggregate real directed edges by program group. Group cycles do not imply feature cycles.
import { compactNetwork } from './compactNetwork.js';
import { statusOf } from './model.js';
import dagre from '@dagrejs/dagre';

export function network(blocks, index, groupOf = (row) => row.parent) {
  const groups = new Map(blocks.map((b) => [b.id, { ...b, members: [], internal: 0, external: 0 }]));
  const links = [],
    linked = new Set(),
    totals = new Map();
  for (const row of index.byId.values()) {
    groups.get(groupOf(row)).members.push(row);
    for (const id of row.depends_on) {
      const source = index.byId.get(id);
      if (!source) continue;
      links.push({ from: id, to: row.id, count: 1 });
      linked.add(id).add(row.id);
      const from = groupOf(source),
        to = groupOf(row);
      if (from === to) {
        groups.get(to).internal++;
        continue;
      }
      groups.get(from).external++;
      groups.get(to).external++;
      const key = JSON.stringify([from, to]);
      if (!totals.has(key)) totals.set(key, { from, to, count: 0 });
      totals.get(key).count++;
    }
  }
  return { groups, groupOf, index, links, linked, bundles: [...totals.values()], missing: index.unresolved };
}

// A group's boundary includes adjacent features from other groups, never their unrelated branches.
export function subgraph(map, group, status = '') {
  const { index } = map;
  const inside = (id) => {
    const row = index.byId.get(id);
    return (!group || map.groupOf(row) === group) && (!status || statusOf(row) === status);
  };
  const links = map.links.filter((e) => inside(e.from) || inside(e.to));
  const linked = new Set(links.flatMap((e) => [e.from, e.to]));
  const missing = map.missing.filter(([id]) => inside(id));
  const isolated = [...index.byId.values()].filter((f) => inside(f.id) && !linked.has(f.id));
  const nodes = [...linked].map((id) => ({ ...index.byId.get(id), outside: !inside(id) }));
  return { nodes, links, linked, missing, isolated, external: nodes.filter((n) => n.outside).length };
}

// Place disconnected networks separately so a single root column doesn't stretch the entire map.
export function layout(nodes, links, groups, layered = false) {
  if (!nodes.length) return { nodes: [], edges: [], width: 0, height: 0 };
  const keys = new Map(nodes.map((n, i) => [n.id, String(i)]));
  const graph = new dagre.graphlib.Graph();
  for (const key of keys.values()) graph.setNode(key);
  for (const e of links) graph.setEdge(keys.get(e.from), keys.get(e.to), { ...e });
  const sets = groups ? [graph.nodes()] : dagre.graphlib.alg.components(graph);
  const parts = sets.map((ids) => draw(graph, ids, nodes, groups, layered)).sort((a, b) => b.height - a.height);
  const area = parts.reduce((total, p) => total + p.width * p.height, 0);
  const limit = Math.max(Math.sqrt(area * 1.85), ...parts.map((p) => p.width));
  const result = { nodes: [], edges: [], width: 0, height: 0 };
  result.large = !groups && sets.some((ids) => ids.length > 55);
  let x = 0,
    y = 0;
  for (const part of parts) {
    if (x + part.width > limit) {
      x = 0;
      y = result.height;
    }
    for (const n of part.nodes) result.nodes.push({ ...n, x: n.x + x, y: n.y + y });
    for (const e of part.edges)
      result.edges.push({ ...e, points: e.points.map((p) => ({ x: p.x + x, y: p.y + y })) });
    x += part.width;
    result.width = Math.max(result.width, x);
    result.height = Math.max(result.height, y + part.height);
  }
  return result;
}

function draw(graph, ids, rows, groups, layered) {
  const member = new Set(ids);
  const g = graph.filterNodes((id) => member.has(id));
  const large = !groups && ids.length > 55;
  const width = groups ? 200 : large ? 110 : 174,
    height = groups ? 104 : large ? 96 : 84;
  g.setGraph({
    rankdir: large ? 'TB' : 'LR',
    nodesep: groups ? 32 : 20,
    ranksep: large ? 128 : groups ? 76 : 66,
    marginx: 22,
    marginy: 24,
  });
  for (const id of ids) g.setNode(id, { width, height });
  const cycles = new Set(groups ? [] : dagre.graphlib.alg.findCycles(g).flat());
  if (large && !layered) {
    const members = ids.map((id) => ({ ...rows[Number(id)], cycle: cycles.has(id) }));
    return compactNetwork(members, g.edges().map((e) => g.edge(e)));
  }
  dagre.layout(g);
  // Reciprocal links may extend beyond Dagre's node bounds. Include their bends and count markers.
  const edges = g.edges().map((e) => g.edge(e));
  const nodes = ids.map((id) => ({ ...rows[Number(id)], ...g.node(id), cycle: cycles.has(id) }));
  const points = edges.flatMap((e) => e.points);
  const dx = Math.max(0, ...points.map((p) => 16 - p.x)),
    dy = Math.max(0, ...points.map((p) => 16 - p.y));
  const bounds = {
    width: Math.max(g.graph().width, ...points.map((p) => p.x + 16)) + dx,
    height: Math.max(g.graph().height, ...points.map((p) => p.y + 16)) + dy,
  };
  for (const point of [...points, ...nodes]) {
    point.x += dx;
    point.y += dy;
  }
  return { ...bounds, nodes, edges };
}

// Focus only changes visibility. Walk each direction independently so a shared dependency
// does not pull unrelated sibling branches into the selected item's impact.
export function focusGraph(map, center, mode) {
  const { index } = map;
  if (!index.byId.has(center)) return null;
  const ids = new Set([center]);
  function walk(neighbors) {
    const seen = new Set([center]);
    for (const id of seen) {
      for (const adjacent of neighbors(id) ?? []) {
        if (!index.byId.has(adjacent)) continue;
        ids.add(adjacent);
        if (mode !== 'direct') seen.add(adjacent);
      }
    }
  }
  if (mode === 'family') walk((id) => index.children.get(id));
  else {
    if (mode !== 'impact') walk((id) => index.byId.get(id).depends_on);
    if (mode !== 'needs') walk((id) => index.next.get(id));
  }
  const links = map.links.filter(({ from, to }) =>
    mode === 'family' ? ids.has(from) || ids.has(to) : ids.has(from) && ids.has(to),
  );
  const linked = new Set(links.flatMap((e) => [e.from, e.to]));
  const isolated = [...ids].filter((id) => !linked.has(id)).map((id) => index.byId.get(id));
  const nodes = [...linked].map((id) => ({ ...index.byId.get(id), outside: !ids.has(id) }));
  return {
    links,
    linked,
    isolated,
    nodes,
    ids,
    external: nodes.filter((n) => n.outside).length,
    missing: map.missing.filter(([id]) => ids.has(id)),
  };
}
