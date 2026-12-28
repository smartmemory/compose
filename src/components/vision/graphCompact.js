// Cards are 150 x 60, idea circles 70 x 70. Include borders and space for edges.
// A compound adds 24px padding per side and a label ABOVE its children.
const DX = 178, DY = 88, INSET = 24;
export const COMPACT_THRESHOLD = 150;

// Traverse neighbors together, starting at the most connected card. Both the
// start order and neighbor order are stable when the input arrives shuffled.
function connectedOrder(nodes, neighbors) {
  const remaining = new Set(nodes);
  const result = [];
  for (const first of nodes) {
    if (!remaining.delete(first)) continue;
    const queue = [first];
    for (let i = 0; i < queue.length; i++) {
      const id = queue[i];
      result.push(id);
      for (const next of neighbors.get(id)) if (remaining.delete(next)) queue.push(next);
    }
  }
  return result;
}

// Place each compound as one rectangle. Its dimensions depend only on its
// visible members, never on where a force simulation pulled a distant card.
export function compactPositions(elements) {
  const labels = new Map();
  const neighbors = new Map();
  const parents = new Map();
  const edges = [];
  for (const { data } of elements) {
    if (data.source != null) edges.push(data);
    else if (data.isGroup || data.isAgentGroup) labels.set(data.id, data.label || '');
    else {
      neighbors.set(data.id, new Set());
      parents.set(data.id, data.parent);
    }
  }
  for (const { source, target } of edges) {
    neighbors.get(source)?.add(target);
    neighbors.get(target)?.add(source);
  }
  const compare = (a, b) => neighbors.get(b).size - neighbors.get(a).size || (a < b ? -1 : a > b ? 1 : 0);
  const ids = [...neighbors.keys()].sort(compare);
  for (const [id, set] of neighbors) neighbors.set(id, [...set].filter((x) => neighbors.has(x)).sort(compare));
  const groups = new Map();
  for (const id of connectedOrder(ids, neighbors)) {
    const key = parents.get(id) ?? id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(id);
  }

  const blocks = [];
  for (const [id, members] of groups) {
    const framed = labels.has(id);
    const inset = framed ? INSET : 0;
    const title = framed ? 12 * labels.get(id).split('\n').length + 14 : 0;
    const rows = Math.max(1, Math.round(Math.sqrt(members.length * 1.25)));
    const cols = Math.ceil(members.length / rows);
    blocks.push({
      members, cols, inset, title,
      width: cols * DX + inset * 2,
      height: Math.ceil(members.length / cols) * DY + inset * 2 + title,
    });
  }

  // Place each block in the lowest available strip. A single tall group
  // must not force all of the next row below its own bottom edge.
  blocks.sort((a, b) => b.height - a.height);
  const area = blocks.reduce((sum, b) => sum + b.width * b.height, 0);
  const pitch = 16;
  const width = blocks.reduce((w, b) => Math.max(w, b.width), Math.sqrt(area * 1.85));
  const skyline = new Uint32Array(Math.ceil(width / pitch));
  const positions = Object.create(null);
  for (const block of blocks) {
    const span = Math.ceil(block.width / pitch);
    let left = 0, top = Infinity;
    for (let x = 0; x + span <= skyline.length; x++) {
      let y = 0;
      for (let i = x; i < x + span && y < top; i++) y = Math.max(y, skyline[i]);
      if (y < top) { left = x; top = y; }
      if (!top) break;
    }
    skyline.fill(top + block.height, left, left + span);
    block.members.forEach((id, i) => {
      positions[id] = {
        x: left * pitch + block.inset + (i % block.cols + 0.5) * DX,
        y: top + block.inset + block.title + (Math.floor(i / block.cols) + 0.5) * DY,
      };
    });
  }
  return positions;
}
