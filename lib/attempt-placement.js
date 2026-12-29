// Recorded at launch. The caller has already matched the job to its receipt.
// Omit missing or contradictory observations. Never project the full job.
const name = value => typeof value === 'string' && /^[a-z0-9][a-z0-9_.:@+-]{0,199}$/i.test(value) ? value : null;
const modelName = value => typeof value === 'string' && value.length <= 200 && value.split('/').every(name) ? value : null;

function agreed(readings, valid = name) {
  const values = [...new Set(readings.filter(value => value != null && value !== ''))];
  return values.length === 1 ? valid(values[0]) : null;
}

export function attemptPlacement(proof, observations, asOf) {
  const { job } = proof;
  const matching = observations.filter(e => e.mark === job.mark && e.label === job.label && e.session === job.session);
  const starts = matching.filter(e => e.tool === 'launch.requested');
  const fields = {
    label: name(job.label),
    session: name(job.session),
    lane: agreed([job.lane, ...matching.map(e => e.lane)]),
    engine: agreed([job.engine, ...starts.map(e => e.engine)]),
    model: agreed([job.model, ...starts.map(e => e.model)], modelName),
    host: name(job.host),
  };
  const start = Number.isFinite(job.started_ts) ? job.started_ts * 1000 : Date.parse(job.started ?? '');
  if (Number.isFinite(start) && start > 0 && start <= asOf) fields.startedAt = new Date(start).toISOString();
  const finished = proof.ended ? Date.parse(proof.at) : NaN;
  if (Number.isFinite(finished) && finished <= asOf) fields.finishedAt = new Date(finished).toISOString();
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value));
}
