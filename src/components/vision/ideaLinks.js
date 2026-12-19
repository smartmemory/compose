// Short codes are local to their owner. A portfolio destination needs the
// project observed in the original promotion receipt, even after a switch.
export function featureHref(roadmap, code, project) {
  if (!roadmap?.workspace || !code || (roadmap.portfolio && !project)) return null;
  return '?' + new URLSearchParams({
    view: 'roadmap-map', rm: roadmap.workspace, rm_tab: 'list',
    rm_item: project ? project + ':' + code : code,
  });
}

export function ideaHref(workspace, idea) {
  return '?' + new URLSearchParams({ view: 'ideabox', ideaWorkspace: workspace, idea });
}
