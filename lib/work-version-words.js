/** Words for the version a step or a question is about (the record: server/work-version.js). Nothing recorded reads "version unknown". */

const short = (hash, length) => hash.slice(0, length);

export function versionWords(version) {
  const { commit, uncommitted, plan, repo, record } = version ?? {};
  if (!commit && !plan && !record) return 'version unknown';
  const code = commit
    ? `version ${short(commit, 7)}${repo ? ` in ${repo}` : ''}${uncommitted ? ' with uncommitted changes' : ''}`
    : 'code version unknown';
  return [code, plan && `plan ${short(plan, 6)}`, record && `record ${short(record, 6)}`].filter(Boolean).join(', ');
}

/**
 * What is different now, as a list of short sentence parts. Only what both sides know is compared, so an empty list means
 * "no difference is known", not "nothing changed".
 */
export function changedSince(version, now) {
  if (!version || !now) return [];
  const changed = [];
  if (version.commit && now.commit && !version.repo && !now.repo) {
    if (version.commit !== now.commit) changed.push('the project is on another commit now');
    else if (version.uncommitted === false && now.uncommitted) changed.push('there are uncommitted changes now');
  }
  if (version.plan && now.plan && version.plan !== now.plan) changed.push('the plan has changed');
  return changed;
}
