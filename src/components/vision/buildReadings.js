/** Scores and findings come from the stream, not the periodically refreshed
 * build records. A step name or the position of a build in the list is never
 * enough to associate these observations with a run. */
export function readingFor(build, msg) {
  if (!msg.flowId || build?.flowId !== msg.flowId) return build;
  switch (msg.subtype) {
    case 'health_score':
      return { ...build, health_score: msg.score, health_breakdown: msg.breakdown, health_missing: msg.missing };
    case 'capability_violation':
      return { ...build, capabilityEvents: [...(build.capabilityEvents ?? []), msg].slice(-200) };
    case 'gate_tier_result':
    case 'gate_tier_failed':
    case 'gate_tier_summary':
      return { ...build, tierEvents: [...(build.tierEvents ?? []), msg].slice(-50) };
    default:
      return build;
  }
}

export function keepReadings(build, previous) {
  if (!build?.flowId) return build;
  const old = previous.find(row => row?.flowId === build.flowId && row.featureCode === build.featureCode);
  if (!old) return build;
  return {
    ...build,
    tierEvents: build.tierEvents ?? old.tierEvents ?? [],
    capabilityEvents: build.capabilityEvents ?? old.capabilityEvents ?? [],
    ...(build.health_score == null && old.health_score != null && {
      health_score: old.health_score, health_breakdown: old.health_breakdown, health_missing: old.health_missing,
    }),
  };
}

export function refreshBuilds(state, workspace, active, others) {
  const current = workspace === state.activeBuildWorkspace ? [state.activeBuild, ...state.otherBuilds] : [];
  const previous = current.length ? [...current, ...(state.previousBuilds ?? [])] : [];
  return {
    activeBuildWorkspace: workspace,
    activeBuild: keepReadings(active, previous),
    otherBuilds: Array.isArray(others) ? others.map(build => keepReadings(build, previous)) : [],
    // The watcher reports the two lists separately, in either order.
    // Keep one previous batch for the handoff, scoped to this workspace.
    previousBuilds: current,
  };
}

export function receiveBuild(state, workspace, update) {
  const same = workspace === state.activeBuildWorkspace;
  const active = same ? state.activeBuild : null;
  const others = same ? state.otherBuilds : [];
  const prior = same ? state.previousBuilds ?? [] : [];
  const next = typeof update === 'function' ? update(active, [...others, ...prior]) : update;
  if (same && next?.flowId === active?.flowId) return { activeBuild: next };
  return refreshBuilds(state, workspace, next, others);
}
