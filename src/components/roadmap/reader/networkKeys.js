// A single tab stop inside the map. Arrow keys move in the direction of the visible cards.
export function nextNode(nodes, current, key) {
  if (key === 'Home') return nodes[0];
  if (key === 'End') return nodes.at(-1);
  const horizontal = key === 'ArrowLeft' || key === 'ArrowRight';
  const sign = key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 1;
  let closest, best = Infinity;
  for (const node of nodes) {
    const forward = sign * (horizontal ? node.x - current.x : node.y - current.y);
    if (forward <= 0) continue;
    const side = Math.abs(horizontal ? node.y - current.y : node.x - current.x);
    const score = forward + side * 2 + (side > forward ? side * 2 : 0);
    if (score < best) {
      best = score;
      closest = node;
    }
  }
  return closest;
}

export function moveFocus(event, plot) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
      !['Home', 'End', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
  const i = plot.nodes.findIndex((node) => 'net-' + node.id === event.target.dataset.rm);
  if (i < 0) return;
  event.preventDefault();
  event.stopPropagation();
  const next = nextNode(plot.nodes, plot.nodes[i], event.key);
  if (!next) return;
  const card = event.currentTarget.querySelectorAll('.net-node')[plot.nodes.indexOf(next)];
  card.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  card.focus({ preventScroll: true });
}
