// Browser history carries identifiers only. Every read, permission and answer
// comes from the selected workspace again, including on a bookmarked visit.
const fields = {
  workspace: 'askWorkspace', src: 'askSource', id: 'askId', version: 'askVersion',
  effort: 'askEffort', step: 'askStep', unit: 'askUnit', run: 'askRun', runStep: 'askRunStep', number: 'askAttempt', at: 'askAt',
};
export function clearDecision(params) {
  for (const name of Object.values(fields)) params.delete(name);
}

export function decisionSearch(search, decision) {
  const params = new URLSearchParams(search);
  clearDecision(params);
  if (decision) for (const [key, name] of Object.entries(fields)) {
    if (decision[key]) params.set(name, decision[key]);
  }
  return params.toString() ? '?' + params.toString().replace(/%3A/gi, ':') : '';
}

export function readDecision(search) {
  const params = new URLSearchParams(search);
  if (!params.has(fields.id)) return null;
  return Object.fromEntries(Object.entries(fields).map(([key, name]) => [key, params.get(name) || '']));
}

export function taskDecision(workspace, row, p) {
  const { src, id, version, effort, step, unit } = row;
  return { workspace, src, id, version, effort, step, unit, run: p?.recorded?.run,
    runStep: p?.recorded?.step, number: p?.recorded?.number, at: p?.recorded?.at };
}

export function requestKey(row) {
  return JSON.stringify([row.src, row.id, row.version || '', row.unit || '']);
}

// Match the raw service step or its projected form. Historical steps remain
// available by exact link but cannot compete for a newly opened question.
export function activeForUnit(step, unit) {
  return Boolean(unit && step.state !== 'done' && !step.gone && !step.today?.gone &&
    (step.unit ?? step.today?.unit) === unit);
}

export function taskAt(data, decision, workspace) {
  if (!decision || !workspace || workspace !== decision.workspace || data?.workElsewhere) return null;
  const e = data?.efforts.find(item => item.id === decision.effort);
  const p = e?.pieces.find(step => step.id === decision.step && (step.unit ?? step.today?.unit) === decision.unit);
  if (!p || p.gone || p.today?.gone || !decision.unit) return null;
  const { recorded } = p;
  if ((recorded?.run || '') !== (decision.run || '') ||
      (recorded?.step || '') !== (decision.runStep || '') ||
      String(recorded?.number || '') !== String(decision.number || '') ||
      (recorded?.at || '') !== (decision.at || '')) return null;
  return { e, p };
}
