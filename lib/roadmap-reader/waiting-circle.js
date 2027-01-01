// A circle of items that wait for each other, found and said the same way by every writer and by the page.

/** The shortest way along prerequisites from one item to another, both ends included. Null when it does not wait for it. */
export function waitingPath(from, to, needs) {
  const cameFrom = new Map([[from, null]]);
  for (const id of cameFrom.keys()) // a Map also hands out the keys added while it is walked
    for (const need of needs(id) ?? []) {
      if (need === to) {
        const path = [to];
        for (let at = id; at !== null; at = cameFrom.get(at)) path.unshift(at);
        return path;
      }
      if (!cameFrom.has(need)) cameFrom.set(need, id);
    }
  return null;
}

/** Every refusal of a circle says it this way. `path` ends with the item it began with. */
export function circleRefusal(path) {
  const split = path.map((id) => [id.slice(0, Math.max(0, id.indexOf(':'))), id.slice(id.indexOf(':') + 1)]);
  const several = new Set(split.map(([project]) => project).filter(Boolean)).size > 1;
  const names = split.map(([project, code]) => code + (several && project ? ' of ' + project : ''));
  return 'This would close a circle in which every item waits for another: ' +
    names.slice(1).map((name, i) => names[i] + ' waits for ' + name).join(', ') +
    '. Nothing was saved. Leave out one of these links.';
}
