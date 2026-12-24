// Sessions and items must belong to the same confirmed workspace snapshot.
// Session summaries, titles, folder names and labels are never identifiers.
function codes(record) {
  return [...new Set([record.featureCode, record.feature_code, record.lifecycle?.featureCode]
    .filter(value => typeof value === 'string' && value.trim()))];
}

export function featureBindings(items) {
  const byCode = new Map();
  const byId = new Map();
  for (const item of items) {
    const names = codes(item);
    if (item.id) byId.set(item.id, names.length === 1 && !byId.has(item.id) ? names[0] : null);
    for (const name of names) {
      if (names.length > 1 || !item.id || byCode.has(name)) byCode.set(name, null);
      else byCode.set(name, item.id);
    }
  }
  return { byCode, byId };
}

export function sessionLink(session, bindings, confirmed) {
  const names = codes(session);
  if (!names.length) {
    return { reason: session.startedFor ? `Started for ${session.startedFor}, which is not in this project` : 'No feature recorded' };
  }
  if (names.length > 1) return { reason: 'Conflicting feature codes' };
  const code = names[0];
  if (!confirmed) return { code, reason: 'Waiting for current project records' };
  // A deleted or renamed bound record must never silently redirect to a
  // newer item that reuses the old code.
  if (session.featureItemId != null) {
    const id = session.featureItemId;
    return bindings.byId.get(id) === code ? { code, id } : { code, reason: 'Bound feature is missing or changed' };
  }
  if (!bindings.byCode.has(code)) return { code, reason: 'No matching feature in this project' };
  const id = bindings.byCode.get(code);
  return id ? { code, id } : { code, reason: 'Feature match is ambiguous' };
}
