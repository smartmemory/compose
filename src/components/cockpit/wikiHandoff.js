import { wikiPath } from '@wiki/components';

// The standalone package can be older than this host. Pin every outbound
// reader address here, including raw URLs emitted by the graph adapter.
export function wikiAddress(frameBase, workspace, path) {
  if (!frameBase || !workspace) return undefined;
  const url = new URL(frameBase + '/ui' + path);
  if (!url.pathname.startsWith('/ui/w/')) url.searchParams.set('workspace', workspace);
  return url.href;
}

export function paneAddress({ frameBase, workspace, pane, doc, code, area, search, graphParams, period }) {
  if (!frameBase || !workspace) return undefined;
  let path;
  switch (pane) {
    case 'full':
      if (!doc?.docId) return undefined;
      path = wikiPath({ kind: 'note', workspace, docId: doc.docId, anchor: doc.anchor });
      break;
    case 'feature':
      path = wikiPath(code ? { kind: 'feature', featureId: code } : { kind: 'features' });
      break;
    case 'ledger': {
      const filters = new URLSearchParams();
      if (period?.days) filters.set('days', String(period.days));
      if (period?.day) filters.set('day', period.day);
      path = filters.size ? '/ledger?' + filters : '/ledger';
      break;
    }
    case 'graph': path = '/graph?' + graphParams; break;
    case 'search': path = wikiPath({ kind: 'search', query: search.query, workspace }); break;
    case 'area':
      path = area ? wikiPath({ kind: 'area', area }) : '/w/' + encodeURIComponent(workspace);
      break;
    default: path = '/' + pane;
  }
  return wikiAddress(frameBase, workspace, path);
}

// A reload may resume an indexed object only after both workspace mappings
// are known. Never persist source text, excerpts, queries or filesystem paths.
export function readerBookmark(hostId, workspace, pane, doc, graphParams) {
  if (!hostId || !workspace) return null;
  const scope = { hostId, workspace, pane };
  if (pane === 'full' && doc?.docId && !doc.ledgerPath) return { ...scope, docId: doc.docId };
  if (pane !== 'graph') return null;
  const graph = {};
  for (const key of ['root', 'view', 'flat', 'papers', 'hops', 'doc']) {
    if (graphParams.has(key)) graph[key] = graphParams.get(key);
  }
  return { ...scope, graph };
}

export function readBookmark(saved, hostId, workspace, pane) {
  if (!hostId || !workspace || saved?.hostId !== hostId || saved.workspace !== workspace || saved.pane !== pane) return null;
  return saved;
}
