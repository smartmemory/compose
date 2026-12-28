/**
 * graph-version.js — one short version of a map, worked out from what is on it (B-GL1).
 *
 * The page and the server both call this, so saved card positions can name the map they were made for. It covers the
 * points, their group and the links between them, in any order. A new title or state leaves the cards where they are, so
 * it is the same version. It tells two maps apart, it protects nothing.
 */
const part = (value) => JSON.stringify(value ?? null);

/** cyrb53: 53 bits, plain JavaScript, the same in the browser and in Node. */
function digest(text) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(16).padStart(14, '0');
}

export function graphVersion({ items = [], connections = [] }) {
  const points = items.map((i) => part([i.id, i.group || null])).sort();
  const links = connections.map((c) => part([c.fromId, c.toId, c.type])).sort();
  return digest(points.join('\n') + '\n\n' + links.join('\n'));
}

export const isGraphVersion = (value) => typeof value === 'string' && /^[0-9a-f]{14}$/.test(value);
