// Several dependency maps in one address. Each map owns its scope, its item and its way back.
export const MOST_MAPS = 6;
const STEPS = 8;
const modes = ['all', 'owner', 'direct', 'needs', 'impact'];

const pack = ({ n, from, mode, id, owner, layered, trail }) => [n, from, mode, id, owner, layered ? 1 : 0, trail];

/** The maps the address names, or none when it cannot be read. */
export function readMaps(text) {
  if (!text) return [];
  try {
    return JSON.parse(text).filter((c) => modes.includes(c[2])).slice(0, MOST_MAPS)
      .map(([n, from, mode, id, owner, layered, trail]) => ({ n, from, mode, id, owner, layered: !!layered, trail }));
  } catch {
    console.warn('The maps in this address cannot be read. Showing one map.');
    return [];
  }
}

export const writeMaps = (cards) => JSON.stringify(cards.map(pack));

/** One more map, right after the one it was opened from. Every other map stays as it is. */
export function addMap(cards, from, { id, owner, mode = 'direct' }) {
  const n = Math.max(...cards.map((c) => c.n)) + 1;
  const at = cards.findIndex((c) => c.n === from);
  return [...cards.slice(0, at + 1), { n, from, mode, id, owner, layered: false, trail: [] }, ...cards.slice(at + 1)];
}

/** A step inside one map. The view before it stays reachable in that map. */
export const stepMap = (cards, n, change) => cards.map((c) => c.n !== n ? c
  : { ...c, ...change, trail: [...c.trail, [c.mode, c.id, c.owner]].slice(-STEPS) });

export const backInMap = (cards, n) => cards.map((c) => {
  if (c.n !== n || !c.trail.length) return c;
  const [mode, id, owner] = c.trail.at(-1);
  return { ...c, mode, id, owner, trail: c.trail.slice(0, -1) };
});
