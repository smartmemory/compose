// Unqualified readers cannot safely bind a different project's code or promote advisory links.
export function localPrerequisite(link) {
  return (
    link?.kind === 'depends_on' &&
    link.to_project === undefined &&
    (link.strength === undefined || link.strength === 'hard')
  );
}

/** Every item that waits for `id`, directly or through others. One of them as a prerequisite of `id` would be a circle. */
export function needing(rows, id, needs = (row) => row.depends_on ?? []) {
  const found = new Set();
  let next = id ? [id] : [];
  while (next.length) {
    const level = new Set(next);
    next = rows.filter((row) => !found.has(row.id) && needs(row).some((need) => level.has(need))).map((row) => row.id);
    for (const row of next) found.add(row);
  }
  return found;
}
