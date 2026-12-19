// Unqualified readers cannot safely bind a different project's code or promote advisory links.
export function localPrerequisite(link) {
  return (
    link?.kind === 'depends_on' &&
    link.to_project === undefined &&
    (link.strength === undefined || link.strength === 'hard')
  );
}
