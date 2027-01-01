// One set of cards, stages and relationships in either orientation. A small
// diagram can use the left gutter for links instead of hiding the first stage.
// Large graphs retain horizontal lanes and the existing text alternative.
export function laneGeometry(columns, available, links) {
  const vertical = available > 0 && available < Math.min(620, 218 * columns.length) && links.length <= 10;
  const step = available ? Math.max(154, Math.min(218, Math.floor(available / columns.length))) : 198;
  const stride = vertical ? 64 : 108;
  const header = vertical ? 24 : 44;
  const cardHeight = vertical ? 56 : 90;
  const gutter = 30;
  const rail = vertical ? 14 + 5 * links.length : 0;
  const width = vertical ? available : step * columns.length;
  const points = new Map();
  let height = 0;
  const stacks = columns.map((items, i) => {
    const top = vertical ? height : 0;
    const left = vertical ? rail : i * step;
    const columnWidth = vertical ? width - rail - 10 : step;
    items.forEach((row, j) => points.set(row.id, {
      x: vertical ? left : left + gutter / 2,
      y: top + header + j * stride,
    }));
    height = Math.max(height, top + header + items.length * stride);
    return { top, left, width: columnWidth };
  });
  return { vertical, step, stride, header, cardHeight, gutter, width, height, points, stacks };
}

// A longer dependency passes outside shorter ones. Keep a separate rail for
// each link, with its arrow at the prerequisite and away from the card text.
export function verticalLinks(edges, points, cardHeight) {
  const span = edge => points.get(edge.to).y - points.get(edge.from).y;
  const order = [...edges].sort((a, b) => span(a) - span(b));
  return order.map(({ from, to }, i) => {
    const a = points.get(from), b = points.get(to);
    const x = a.x - 12 - 5 * i;
    const y = a.y + cardHeight / 2 + 6, z = b.y + cardHeight / 2 - 6;
    return {
      edge: order[i],
      d: 'M' + a.x + ' ' + y + ' H' + (x + 4) + ' q-4 0 -4 4 V' + (z - 4) + ' q0 4 4 4 H' + b.x,
    };
  });
}
