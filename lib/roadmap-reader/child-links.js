// Names visible in a parent roadmap. The canonical identity is the workspace
// AND its local record ID, which can itself include an enrolled project.
export function childLinks(owner) {
  const byName = new Map();
  if (!owner.links.length) return byName;
  const local = new Set(owner.integrationItems ?? []);
  for (const row of [...owner.rows, ...(owner.references ?? [])]) local.add(row.id);
  for (const link of owner.links) {
    const { workspace, code, copy } = link;
    const id = link.id ?? code;
    const qualified = id.includes(':') ? id : workspace + ':' + id;
    const short = code.slice(code.indexOf(':') + 1);
    for (const name of new Set([code, id, copy, short, qualified])) {
      if (!name || local.has(name)) continue;
      const prior = byName.get(name);
      if (link.ambiguous || (prior && (prior.workspace !== workspace || prior.id !== id))) {
        byName.set(name, { ambiguous: true, status: null });
      } else if (name.includes(':') && name !== qualified) {
        // A qualified historical copy cannot vouch for a different project.
        byName.set(name, { workspace, id: name, code, status: null });
      } else {
        byName.set(name, { ...link, id });
      }
    }
  }
  return byName;
}
