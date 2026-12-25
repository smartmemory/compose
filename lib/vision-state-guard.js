/**
 * What every reader of vision-state.json checks before it builds maps from the file or writes it back
 * (COMP-VISION-PERSIST-1). An item or connection without its own id would be collapsed by an id-keyed map, and the next
 * save would drop it for good, so such a file is refused and left as it is.
 *
 * A gate needs an id for the same reason. Repeated gate ids are allowed: a known legacy shape that both readers merge on
 * load.
 */

/** Throws when `state` is not a state object, or when a record has no id, or an item or connection shares one. */
export function assertUniqueIds(state) {
  if (!state || typeof state !== 'object' || Array.isArray(state)) throw new Error('not a state object');
  for (const key of ['items', 'connections', 'gates']) {
    if (state[key] != null && !Array.isArray(state[key])) throw new Error(`${key} is not a list`);
  }
  for (const key of ['items', 'connections', 'gates']) {
    const seen = new Set();
    for (const [index, record] of (state[key] ?? []).entries()) {
      if (key === 'gates' && (!record || typeof record !== 'object' || Array.isArray(record))) throw new Error(`gates[${index}] is not a gate record`);
      const id = record?.id;
      if (typeof id !== 'string' || !id) throw new Error(`${key}[${index}] has no id`);
      if (key !== 'gates' && seen.has(id)) throw new Error(`${key}[${index}] has the id ${id}, which is repeated`);
      seen.add(id);
    }
  }
}

/**
 * The API server's exit code when the state file of its workspace cannot be read at start. A restart reads the same
 * file and fails again, so the supervisor stops Compose on it. (78 is EX_CONFIG: the setup needs a person.)
 */
export const VISION_STATE_UNREADABLE_EXIT = 78;

/** The error for a change that was undone because it did not reach the disk. */
export function visionStateNotSaved(dataFile, what, cause) {
  return Object.assign(
    new Error(`[vision] failed to persist ${what} to ${dataFile} (${cause}); nothing was changed, so it can be retried`),
    { code: 'VisionStateNotSaved' },
  );
}

/**
 * The error for a change that was undone because a command saved another change of the same record first. For whoever handles
 * it, it is a change that was not saved; `changedElsewhere` and the text, which a person reads, say why.
 */
export function visionStateChanged() {
  return Object.assign(
    new Error('A command changed the same thing first, so your change was not saved. What it saved is shown now. Look at it, then make your change again if it is still needed.'),
    { code: 'VisionStateNotSaved', changedElsewhere: true },
  );
}

/** The error for a state file that exists but cannot be used. */
export function visionStateUnreadable(dataFile, cause) {
  return Object.assign(
    new Error(`vision-state.json cannot be read (${cause.message}); it was left unchanged. Repair or move ${dataFile}, then retry`, { cause }),
    { code: 'VisionStateUnreadable' },
  );
}
