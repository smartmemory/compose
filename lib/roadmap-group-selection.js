// Keep large whole-group selections compact in URLs. Re-resolve only on the reviewed revision.
export function groupSelection(data, pick) {
  if (
    !data ||
    !pick ||
    pick.revision !== data.revision ||
    !Array.isArray(pick.groups) ||
    !pick.groups.length ||
    !pick.groups.every((g) => typeof g === 'string' && g)
  )
    return [];
  const groups = new Set(pick.groups);
  return data.features.filter(
    (r) =>
      groups.has(r.parent) &&
      !r.archived &&
      r.commitment !== 'active' &&
      (!pick.project || (r.project ?? data.project) === pick.project) &&
      ['PLANNED', 'BLOCKED', 'IN_PROGRESS', 'PARTIAL'].includes(r.status),
  );
}
