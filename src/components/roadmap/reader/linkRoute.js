// Route around disjoint card rectangles, preserving the direction of the underlying edge.
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const border = (a, b) => {
  const dx = b.x - a.x, dy = b.y - a.y;
  const t = 0.5 / Math.max(Math.abs(dx) / a.width, Math.abs(dy) / a.height);
  return { x: a.x + dx * t, y: a.y + dy * t };
};

export function obstacle(n) {
  const w = n.width / 2 + 10, h = n.height / 2 + 10;
  return { id: n.id, left: n.x - w, top: n.y - h, right: n.x + w, bottom: n.y + h };
}

// Times on the line where it enters and leaves this box. Tangencies are clear.
function crossing(a, b, box) {
  const { left, top, right, bottom } = box;
  if (Math.max(a.x, b.x) <= left || Math.min(a.x, b.x) >= right ||
      Math.max(a.y, b.y) <= top || Math.min(a.y, b.y) >= bottom) return null;
  const dx = b.x - a.x, dy = b.y - a.y;
  const x0 = (left - a.x) / dx, x1 = (right - a.x) / dx;
  const y0 = (top - a.y) / dy, y1 = (bottom - a.y) / dy;
  const start = Math.max(Math.min(x0, x1), Math.min(y0, y1), 0);
  const end = Math.min(Math.max(x0, x1), Math.max(y0, y1), 1);
  if (end - start < 1e-8) return null;
  const side = (t) => t === y0 ? 0 : t === x1 ? 1 : t === y1 ? 2 : 3;
  return { box, start, end, enter: side(start), exit: side(end) };
}

// Successive cuts cannot touch one another because each card has a reserved gap.
function detour({ box: { left, right, top, bottom }, enter, exit }, a, b) {
  const corners = [{ x: left, y: top }, { x: right, y: top }, { x: right, y: bottom }, { x: left, y: bottom }];
  if ((enter + 1) % 4 === exit) return [corners[exit]];
  if ((exit + 1) % 4 === enter) return [corners[enter]];
  const first = [corners[(enter + 1) % 4], corners[exit]];
  const second = [corners[enter], corners[(exit + 1) % 4]];
  const cost = ([u, v]) => distance(a, u) + distance(v, b);
  return cost(first) <= cost(second) ? first : second;
}

export function linkRoute(a, b, boxes) {
  const others = boxes.filter((box) => box.id !== a.id && box.id !== b.id);
  const cuts = others.map((box) => crossing(a, b, box)).filter(Boolean).sort((u, v) => u.start - v.start);
  if (!cuts.length) return [border(a, b), border(b, a)];
  const point = (t) => ({ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) });
  const path = [a];
  for (const cut of cuts) {
    // Keep the entry and exit on the original segment until a clear shortcut is found.
    const entry = point(cut.start);
    const leave = point(cut.end);
    path.push(entry, ...detour(cut, entry, leave), leave);
  }
  path.push(b);
  const result = [a];
  for (let i = 0; i < path.length - 1;) {
    let next = path.length - 1;
    while (next > i + 1 && others.some((box) => crossing(path[i], path[next], box))) next--;
    result.push(path[next]);
    i = next;
  }
  result[0] = border(a, result[1]);
  result[result.length - 1] = border(b, result.at(-2));
  return result;
}
