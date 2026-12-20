// Spread connected records in two dimensions. All coordinates belong to this drawing only.
import { linkRoute, obstacle } from './linkRoute.js';
import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY } from 'd3-force';

const width = 156, height = 98;
const gap = 28;

// Use unit circles in simulation space. Stretch the finished map to fit rectangular labels.
export function compactNetwork(nodes, links) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const springs = links.map(({ from, to }) => ({ source: byId.get(from), target: byId.get(to) }));
  const simulation = forceSimulation(nodes).stop()
    .force('links', forceLink(springs).distance(1.55))
    .force('spread', forceManyBody().strength(-0.23).distanceMax(8))
    .force('x', forceX().strength(0.045))
    .force('y', forceY().strength(0.07))
    .force('padding', forceCollide(0.74).iterations(2))
    .alphaDecay(0.065);
  simulation.tick(70);
  const left = Math.min(...nodes.map((n) => n.x));
  const top = Math.min(...nodes.map((n) => n.y));
  // A last, deterministic placement pass keeps even high-degree hubs clear of labels.
  const placed = [];
  for (const n of nodes) {
    Object.assign(n, { width, height, x: (n.x - left) * (width + gap), y: (n.y - top) * (height + gap) });
    while (placed.some((other) => Math.abs(n.x - other.x) < width + gap && Math.abs(n.y - other.y) < height + gap))
      n.y += height + gap;
    placed.push(n);
  }
  for (const n of nodes) {
    n.x += width / 2 + gap;
    n.y += height / 2 + gap;
  }
  const boxes = nodes.map(obstacle);
  return {
    width: Math.max(...nodes.map((n) => n.x)) + width / 2 + gap,
    height: Math.max(...nodes.map((n) => n.y)) + height / 2 + gap,
    nodes,
    edges: links.map((edge) => {
      const a = byId.get(edge.from), b = byId.get(edge.to);
      const points = a === b ? loop(a) : linkRoute(a, b, boxes);
      return { ...edge, points, routed: a !== b };
    }),
  };
}

function loop({ x, y }) {
  const right = x + width / 2;
  return [{ x: right, y: y - 16 }, { x: right + gap, y: y - 24 },
    { x: right + gap, y: y + 24 }, { x: right, y: y + 16 }];
}
