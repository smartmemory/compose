// Draw dependencies toward the prerequisite. Route long links through the gaps between rows.
import React, { useId } from 'react';
import { verticalLinks } from './laneGeometry.js';

function line(from, to, step, gutter, cardHeight) {
  const a = from.x + step - gutter,
    b = to.x;
  const y = from.y + cardHeight / 2,
    z = to.y + cardHeight / 2;
  if (b - a <= gutter)
    return 'M' + a + ' ' + y + ' C' + (a + 18) + ' ' + y + ' ' + (b - 18) + ' ' + z + ' ' + b + ' ' + z;
  const bridge = Math.min(from.y, to.y) - 9;
  return 'M' + a + ' ' + y + ' h10 V' + bridge + ' H' + (b - 10) + ' V' + z + ' H' + b;
}

export function LaneEdges({ diagram, edges, pick, highlight }) {
  const { width, height, points, step, gutter, cardHeight, vertical } = diagram;
  const links = vertical ? verticalLinks(edges, points, cardHeight) : edges.map(edge => ({
    edge, d: line(points.get(edge.from), points.get(edge.to), step, gutter, cardHeight),
  }));
  const marker = useId().replaceAll(':', '');
  return (
    <svg width={width} height={height} aria-hidden="true">
      <defs>
        {['critical', 'other', 'active'].map((name) => (
          <marker
            key={name}
            id={marker + name}
            viewBox="0 0 8 8"
            refX="8"
            refY="4"
            orient="auto-start-reverse"
            markerWidth="8"
            markerHeight="8"
            markerUnits="userSpaceOnUse"
          >
            <path d="M0 0 L8 4 L0 8Z" fill={'var(--lp-' + name + ')'} />
          </marker>
        ))}
      </defs>
      {links.map(({ edge, d }, i) => {
        const active = pick === edge.from || pick === edge.to;
        const tone = active ? 'active' : edge.critical ? 'critical' : 'other';
        return (
          <path
            key={i}
            d={d}
            fill="none"
            stroke={'var(--lp-' + tone + ')'}
            strokeWidth={active ? 2.8 : edge.critical ? 2 : 1.4}
            opacity={highlight && !active ? 0.28 : 1}
            markerStart={'url(#' + marker + tone + ')'}
          >
            <title>{edge.to + ' depends on ' + edge.from}</title>
          </path>
        );
      })}
    </svg>
  );
}
