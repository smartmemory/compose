// `lane=module:<name>` opens one module of a project's map, with or without a lane of its own.
export const MODULE_PREFIX = 'module:';

// Short codes are local to their owner. A portfolio destination needs the
// project observed in the original promotion receipt, even after a switch.
export function featureHref(roadmap, code, project) {
  if (!roadmap?.workspace || !code || (roadmap.portfolio && !project)) return null;
  return '?' + new URLSearchParams({
    view: 'roadmap-map', rm: roadmap.workspace, rm_tab: 'list',
    rm_item: project ? project + ':' + code : code,
  });
}

// "Belongs to" is text an author wrote. A word that names a module of a known
// project opens it there. A name several projects use gives one link for each.
export function mapTargets(mapsTo, model) {
  const projects = model?.configured && Array.isArray(model.projects) ? model.projects : [];
  return String(mapsTo ?? '').split(',').map(text => text.trim()).filter(Boolean).map(text => ({
    text,
    modules: projects.filter(p => p.modules?.some(m => m.name === text)).map(p => ({
      project: p.label ?? p.name,
      name: p.name,
      lane: MODULE_PREFIX + text,
      href: '?' + new URLSearchParams({ view: 'graph', project: p.name, lane: MODULE_PREFIX + text }),
    })),
  }));
}

export function ideaHref(workspace, idea) {
  return '?' + new URLSearchParams({ view: 'ideabox', ideaWorkspace: workspace, idea });
}
