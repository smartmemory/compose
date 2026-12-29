/**
 * Cadence reports its last fleet-wide scheduling decision. Compose also has
 * project-specific start rules. Apply those after the raw cache on both reads,
 * keeping the original verdict separate from any newer local evidence.
 */
export async function projectReadiness(req, board, key, { timeoutMs = 10_000 } = {}) {
  const check = req.app?.locals?.checkReadyUnits;
  if (!check || !Array.isArray(board?.[key])) return board;
  const candidate = unit => unit.column === 'ready';
  const offered = board[key].filter(candidate);
  if (!offered.length && !board.readiness?.launchable) return board;

  let entries;
  let unavailable = 'Start checks are unavailable for this project.';
  if (offered.length) {
    let timer;
    try {
      // Project checks are local reads. A stalled one must not hold the fleet
      // stream open or count Cadence's previous verdict as an admission.
      const list = await Promise.race([
        check(req, new Set(offered.map(unit => unit.id))),
        new Promise(resolve => { timer = setTimeout(() => resolve(null), timeoutMs); }),
      ]);
      if (list === null) unavailable = 'Start checks did not finish in time. Refresh to check again.';
      else if (list.readOnly) unavailable = 'The launcher is unavailable. Open Start for details.';
      else if (list.sources.readable) entries = new Map(list.entries.map(entry => [entry.id, entry]));
      else unavailable = 'The work lists could not be read in full. Open Start for details.';
    } catch {
      // An unbound workspace or unreadable project is not proof that a unit can start.
    } finally { clearTimeout(timer); }
  }
  const previouslyAllowed = offered.filter(unit => unit.decision === 'launchable').length;
  let accepted = 0;
  const units = board[key].map(unit => {
    if (!candidate(unit)) return unit;
    const entry = entries?.get(unit.id);
    const local = entry && unit.lane === entry.lane;
    if (!local && unit.decision !== 'launchable') return unit;
    if (local && entry.launchable) {
      accepted++;
      if (unit.decision !== 'launchable') return {
        ...unit, cadenceDecision: unit.decision, decision: 'launchable',
        blocker: null, blockers: [], briefLacks: [], briefNamesModel: true,
      };
      // A corrected brief may be newer than the cached hint on the board.
      return unit.briefLacks?.length || unit.briefNamesModel === false
        ? { ...unit, briefLacks: [], briefNamesModel: true } : unit;
    }
    const reason = local ? entry.why || 'Start refused.' : entries
      ? 'No matching start in this project and lane. Check the project and refresh the list.'
      : unavailable;
    return {
      ...unit, cadenceDecision: unit.decision, decision: local ? 'blocked' : 'unknown',
      blocker: reason, blockers: [...new Set([reason, ...(unit.blockers ?? [])])],
    };
  });
  const raw = board.readiness;
  const known = Number.isInteger(raw?.launchable) && raw.launchable === previouslyAllowed && (!offered.length || entries);
  return {
    ...board, [key]: units,
    readiness: raw ? {
      ...raw, cadenceLaunchable: raw.launchable, launchable: known ? accepted : null,
      ...(!known && { unavailableReason: raw.launchable !== previouslyAllowed
        ? 'The queue changed since Cadence counted it. The total will return when the readings agree.'
        : unavailable }),
    } : raw,
  };
}

/** Ask the read-only Cadence handler in-process. Forward the real Host when a browser calls it. */
export function readBelt(handler, req = { method: 'GET', url: '/api/belt', headers: { host: '127.0.0.1' } }) {
  let timeout;
  return new Promise((resolve, reject) => {
    timeout = setTimeout(() => reject(new Error('Cadence did not answer in time.')), 20_000);
    let status = 200;
    const chunks = [], headers = {};
    const res = {
      writeHead(code, fields) { status = code; Object.assign(headers, fields); return res; },
      setHeader(name, value) { headers[name] = value; },
      write(part) { chunks.push(String(part)); return true; },
      end(body) {
        if (body) chunks.push(String(body));
        try { resolve({ status, headers, body: JSON.parse(chunks.join('')) }); }
        catch { reject(new Error(`belt ${status}: not JSON`)); }
      },
    };
    Promise.resolve(handler(req, res)).catch(reject);
  }).finally(() => clearTimeout(timeout));
}
