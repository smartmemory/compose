// Keep a Monitor drill-down specific to its workspace. No request content or
// decision is encoded. A copied link is only a request to read the selection.
const fields = ['workspace', 'find', 'lane', 'repo', 'end', 'days', 'from', 'until', 'kind', 'chart', 'sort', 'page', 'record', 'layout', 'product', 'status', 'listPage', 'listSort'];
const key = name => 'monitor' + name[0].toUpperCase() + name.slice(1);
export function clearMonitor(params) {
  for (const name of fields) params.delete(key(name));
}

// Legacy deep links carry activity filters without a layout. Resolve the
// default before writing the first filter so a bare home stays on Portfolio.
export function monitorScope(selection) {
  const layout = selection.layout || (Object.keys(selection).length ? 'activity' : 'portfolio');
  return { layout, product: selection.product, status: selection.status };
}

export function withMonitor(search, workspace, selection) {
  const p = new URLSearchParams(search);
  clearMonitor(p);
  for (const name of fields.slice(1)) {
    if (selection[name] == null || selection[name] === '') continue;
    p.set(key('workspace'), workspace);
    p.set(key(name), selection[name]);
  }
  return p.size ? '?' + p.toString() : '';
}

export function monitorLocation(search, workspace) {
  const p = new URLSearchParams(search);
  const values = fields.filter(name => p.has(key(name)));
  if (!values.length) return {};
  const bad = { invalid: true };
  if (!workspace || p.get(key('workspace')) !== workspace) return bad;
  const out = {};
  for (const name of values) {
    const v = p.get(key(name));
    if (!v || v.length > 512 || p.getAll(key(name)).length !== 1) return bad;
    if (name === 'workspace') continue;
    if (['from', 'until', 'days', 'page', 'listPage'].includes(name)) {
      if (!/^\d+$/.test(v) || !Number.isSafeInteger(+v)) return bad;
      out[name] = +v;
    } else out[name] = v;
  }
  if (out.end && (!/^\d{4}-\d\d-\d\d$/.test(out.end) || !Number.isFinite(Date.parse(out.end)) ||
      new Date(out.end).toISOString().slice(0, 10) !== out.end)) return bad;
  if (out.days != null && ![1, 7, 14, 28].includes(out.days)) return bad;
  if (out.layout && !['portfolio', 'landscape', 'command', 'activity'].includes(out.layout)) return bad;
  // The place in Command center's table is apart from `page` and `sort`, which belong to the Activity list below it.
  if ((out.product || out.status || 'listPage' in out || out.listSort) && !out.layout) return bad;
  if (out.listSort && out.listSort !== 'state') return bad;
  if (out.chart && !['skyline', 'trend', 'calendar', 'board'].includes(out.chart)) return bad;
  if (out.kind && !['dispatch', 'review', 'fix', 'land'].includes(out.kind)) return bad;
  if (out.sort && !['latest', 'oldest', 'lane'].includes(out.sort)) return bad;
  if (('from' in out || 'until' in out) && !(out.from < out.until && Number.isFinite(+new Date(out.until)))) return bad;
  return out;
}
