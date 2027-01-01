// Match queue labels against registered products and projects. Unknown labels
// stay literal. A name shared by two IDs is never an assignment by itself.
const fold = value => value?.toUpperCase();

export function directory(entries = []) {
  const ids = new Map();
  const names = new Map();
  for (const entry of entries) {
    ids.set(entry.id, entry);
    for (const label of [entry.id, entry.name].filter(Boolean)) {
      const key = fold(label);
      if (!names.has(key)) names.set(key, new Set());
      names.get(key).add(entry.id);
    }
  }
  const matches = label => names.get(fold(label));
  return {
    ids,
    resolve(label) {
      const found = matches(label);
      return found?.size > 1 ? null : found?.values().next().value ?? label;
    },
    agrees(label, id) {
      if (!label || label === id) return true;
      if (ids.has(label)) return false;
      return matches(label)?.has(id) ?? false;
    },
    display(id) {
      const label = ids.get(id)?.name || id;
      return matches(label)?.size > 1 ? label + ' (' + id + ')' : label;
    },
  };
}

// A saved ID is exact even if a newer product now shares its display name.
// Keep the choices in the registry available even when the period has no work.
export function productFilter(groups, entries, label) {
  const products = new Map(groups.map(g => [g.productId, g.product]));
  const names = directory(entries);
  for (const id of names.ids.keys()) products.set(id, names.display(id));
  if (!label || products.has(label)) return { products, id: label };
  const id = names.resolve(label);
  if (id === null) return { products, ambiguous: true };
  const match = groups.find(g => g.product === label);
  if (!products.has(id) && !match) products.set(label, label);
  return { products, id: match?.productId ?? id };
}

// A listed product is not proof of a readable roadmap. Name each one whose folder
// is not there, or that holds no record yet, so neither reads as "no work".
export function roadmapGaps(registry, features) {
  const products = directory(registry?.products), projects = directory(registry?.projects);
  const planned = new Set((features ?? []).map(f => f.product));
  return (registry?.products ?? []).flatMap(({ id }) => {
    const own = (registry.projects ?? []).filter(p => p.product === id);
    const absent = own.filter(p => p.absent);
    const name = products.display(id);
    if (absent.length && absent.length < own.length)
      return absent.map(p => ({ product: id, label: name + ' / ' + projects.display(p.id), why: 'its roadmap folder does not exist' }));
    if (absent.length) return [{ product: id, label: name, why: 'its roadmap folder does not exist' }];
    return planned.has(id) ? [] : [{ product: id, label: name, why: 'its roadmap has no records yet' }];
  });
}

// A group can change while its record is open. Keys are scoped to one workspace
// and generated from the lane and unit by inspectIndex, independent of labels.
export function locateEvidence(groups, detail) {
  if (detail.key) {
    let match;
    for (const group of groups) {
      for (const row of group.rows) {
        if (row.key !== detail.key) continue;
        if (match) return {};
        match = { group, row };
      }
    }
    return match ?? {};
  }
  const group = groups.find(g => g.key === detail.group);
  return { group, day: group?.days.find(d => d.from === detail.day) };
}
