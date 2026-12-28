import React from 'react';
import { ChevronRight, Crosshair, GitBranch, X } from 'lucide-react';
import { ancestors, focusAddress, parallelAddress } from './navigation.js';

export function RoadmapTrail({ data, index, route, tab, go }) {
  const row = index.byId.get(route.item);
  const groupId =
    row?.parent ||
    (tab === 'network' || tab === 'lanes' ? route.cluster : tab === 'map' || tab === 'list' ? route.group : '');
  const group = data.blocks.find((b) => b.id === groupId);
  if (!row && !group) return null;
  const project = data.portfolio?.projects?.find((p) => p.id === (row?.project ?? data.project));
  const product = data.portfolio?.products?.find((p) => p.id === project?.product);
  const parents = ancestors(index, row);
  const drill = (cluster) =>
    go({
      tab: 'network',
      cluster,
      scale: cluster ? 'features' : 'overview',
      center: '',
      lens: '',
      item: '',
      target: '',
      source: '',
      dest: '',
      find: '',
    });
  return (
    <div className="rr-line rr-between rr-trail">
      <nav className="rr-line" aria-label="Roadmap hierarchy">
        <button onClick={() => drill('')}>Roadmap</button>
        {project && (
          <>
            <ChevronRight />
            <button onClick={() => go({ tab: 'portfolio', project: project.id })}>
              {product && product.name !== project.name ? product.name + ' / ' : ''}
              {project.name}
            </button>
          </>
        )}
        {group && group.id !== project?.id && (
          <>
            <ChevronRight />
            <button onClick={() => drill(group.id)} title={group.title}>
              {group.title}
            </button>
          </>
        )}
        {parents.map((parent) => (
          <React.Fragment key={parent.id}>
            <ChevronRight />
            <button onClick={() => go(focusAddress(parent, 'family'))} title={parent.title}>
              {parent.code ?? parent.id}
            </button>
          </React.Fragment>
        ))}
        {row && (
          <>
            <ChevronRight />
            <b title={row.title}>{row.code ?? row.id}</b>
          </>
        )}
      </nav>
      <div className="rr-line">
        {row && (tab !== 'network' || (!route.cluster && route.scale !== 'features')) && tab !== 'work' && (
          <button onClick={() => go(focusAddress(row))}>
            <Crosshair />
            Focus network
          </button>
        )}
        {row &&
          index.children.has(row.id) &&
          !(tab === 'network' && route.lens === 'family' && route.center === row.id) && (
            <button onClick={() => go(focusAddress(row, 'family'))}>Child items</button>
          )}
        {tab !== 'lanes' && (
          <button onClick={() => go(parallelAddress(row?.id, group?.id))}>
            <GitBranch />
            {row ? 'Show paths' : 'Group paths'}
          </button>
        )}
        {row && tab !== 'network' && tab !== 'work' && tab !== 'activity' && (
          <button
            aria-label="Clear roadmap selection"
            onClick={() => go({ item: '', feature: '', ...(tab === 'graph' ? { tab: 'list', target: '' } : {}) })}
          >
            <X />
          </button>
        )}
      </div>
    </div>
  );
}
