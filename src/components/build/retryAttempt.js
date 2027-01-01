// Newest first, BEFORE text filtering or paging. A hidden success supersedes
// a failure. The service checks the entire file again when asked.
export function eligibleAttempt(rows, index, damaged = 0) {
  const row = rows[index];
  return !damaged && ['failed', 'aborted'].includes(row?.status) && ['feature', 'bug'].includes(row.mode)
    && typeof row.featureCode === 'string' && Boolean(row.featureCode.trim()) && typeof row.completedAt === 'string' && Number.isFinite(Date.parse(row.completedAt))
    && (row.flowId == null || (typeof row.flowId === 'string' && Boolean(row.flowId.trim())))
    && rows.findIndex(other => other?.featureCode === row.featureCode) === index
    && !rows.some((other, i) => i !== index && other?.featureCode === row.featureCode &&
      other.completedAt === row.completedAt && (other.flowId ?? null) === (row.flowId ?? null));
}

/** Only an identity crosses the room boundary, never a plan or permission to start. */
export function retryTarget(workspaceId, row) {
  const { featureCode, mode, completedAt, flowId = null } = row;
  return { kind: 'retry-review', workspaceId, featureCode, mode, completedAt, flowId };
}

export function selectedAttempt(workspaceId, target, data) {
  if (!workspaceId || target?.workspaceId !== workspaceId || target.kind !== 'retry-review'
    || !Array.isArray(data?.builds) || !eligibleAttempt(data.builds, 0, data.damaged)) return null;
  const latest = data.builds[0];
  return latest.featureCode === target.featureCode && latest.mode === target.mode
    && latest.completedAt === target.completedAt && (latest.flowId ?? null) === target.flowId ? latest : null;
}
