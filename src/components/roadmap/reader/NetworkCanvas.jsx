// A single scrollable canvas for program groups and feature networks. Keep zoom centered on the current view.
import React, { useId, useLayoutEffect, useState, useRef } from 'react';
import { Minus, Plus, Maximize, Check, Circle, CircleDashed, CircleHelp, CirclePause, Ban, Clock3, TriangleAlert } from 'lucide-react';
import { GroupPreview, clippedTitle } from './GroupPreview.jsx';
import { useMapPosition } from './mapPosition.js';
import { moveFocus } from './networkKeys.js';
import { done, graphStatus, saidOf } from './model.js';

/** `start`: open with readable text, on this item. Without it use a junction. Fit always shows the whole map. */
const READABLE = 0.68, READABLE_PHONE = 0.75;

/** `sync`: a Set shared by canvases that show one place at one size. A scroll or zoom in one moves the others along. */
function useZoom(plot, groups, selected, sync, start, positionKey) {
  const box = useRef(null);
  const [fit, setFit] = useState(1);
  const [phone, setPhone] = useState(false);
  const [zoom, setZoom] = useState(null);
  // Keep names readable on entry. Explicit Fit still shows the whole map.
  const minimum = groups ? 0.49 : phone ? READABLE_PHONE : READABLE;
  const scale = zoom === 'fit' ? fit : zoom ?? Math.max(minimum, fit);
  const center = useRef(null);
  useLayoutEffect(() => {
    const el = box.current;
    function measure() {
      const maxHeight = window.innerHeight * (el.closest('[data-expanded-visual]') ? 0.78 : 0.64) - 3;
      setPhone(el.clientWidth < 420);
      setFit(Math.min(1.15, (el.clientWidth - 2) / plot.width, maxHeight / plot.height));
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      window.removeEventListener('resize', measure);
      observer.disconnect();
    };
  }, [plot]);

  useLayoutEffect(() => {
    const el = box.current;
    const from = zoom === null && scale > fit && plot.nodes.find((n) => n.id === start);
    if (from) center.current = from;
    if (!center.current && !groups && zoom === null && scale > fit && plot.nodes.length) {
      // Enter near a real junction, including when the largest component has a sparse corner.
      const degree = new Map();
      for (const edge of plot.edges)
        for (const id of [edge.from, edge.to]) degree.set(id, (degree.get(id) || 0) + 1);
      center.current = plot.nodes.find(n => n.id === selected) ??
        plot.nodes.reduce((a, b) => (degree.get(b.id) ?? 0) > (degree.get(a.id) ?? 0) ? b : a);
    }
    if (!center.current) return;
    const { x, y } = center.current;
    el.scrollLeft = x * scale - el.clientWidth / 2;
    el.scrollTop = y * scale - el.clientHeight / 2;
    center.current = null;
  }, [plot, scale, groups, zoom, fit, start]);
  function resize(value, point) {
    const el = box.current;
    const dest = point ?? {
      x: (el.scrollLeft + el.clientWidth / 2) / scale,
      y: (el.scrollTop + el.clientHeight / 2) / scale,
    };
    if (value === null) {
      center.current = null;
      el.scrollLeft = 0;
      el.scrollTop = 0;
      setZoom('fit');
      return;
    }
    if (value === scale) {
      el.scrollLeft = dest.x * scale - el.clientWidth / 2;
      el.scrollTop = dest.y * scale - el.clientHeight / 2;
    } else center.current = dest;
    setZoom(value);
  }
  const view = useRef(null);
  view.current = { box, resize };
  useLayoutEffect(() => {
    if (!sync) return undefined;
    const el = box.current;
    const follow = () => {
      for (const other of sync) {
        const to = other.current.box.current;
        if (other === view || !to) continue;
        if (Math.abs(to.scrollLeft - el.scrollLeft) > 1) to.scrollLeft = el.scrollLeft;
        if (Math.abs(to.scrollTop - el.scrollTop) > 1) to.scrollTop = el.scrollTop;
      }
    };
    sync.add(view);
    el.addEventListener('scroll', follow);
    return () => {
      sync.delete(view);
      el.removeEventListener('scroll', follow);
    };
  }, [sync]);
  const resizeAll = (value) => { for (const other of sync ?? [view]) other.current.resize(value); };
  useLayoutEffect(() => {
    if (!selected || groups) return;
    const node = plot.nodes.find((n) => n.id === selected);
    if (node) resize(Math.max(1, scale), node);
  }, [selected, plot, groups]);
  useMapPosition(box, positionKey, zoom, setZoom, center);
  return { box, scale, resize: resizeAll, fit };
}

// The other drawing is a new canvas: the button that asked for it takes the focus back there.
let layoutPressed = false;
function takeFocusBack(button) {
  if (!button || !layoutPressed) return;
  layoutPressed = false;
  button.focus();
}

export function NetworkCanvas({ plot, groups, selected, matches, choose, openPair, heading, toggleLayout, layered, zoomToSelection = true, label = 'Dependency map', sync, start, positionKey }) {
  const arrow = 'net-arrow' + useId();
  const { box, scale, resize, fit } = useZoom(plot, groups, zoomToSelection ? selected : null, sync, start, positionKey);
  const [hover, setHover] = useState('');
  const [cursor, setCursor] = useState('');
  const entry = [cursor, selected].find((id) => id && plot.nodes.some((n) => n.id === id)) || plot.nodes[0]?.id;
  const [preview, setPreview] = useState(null);
  const drag = useRef(null);
  const singleProject = React.useMemo(
    () => !plot.nodes.some((node) => node.workspace) && new Set(plot.nodes.map((node) => node.project)).size === 1,
    [plot],
  );
  const hovered = plot.nodes.find((n) => n.id === hover);
  const highlight = hover || (plot.nodes.some((n) => n.id === selected) ? selected : null);
  const near = new Set([highlight]);
  for (const edge of plot.edges) {
    if (edge.from === highlight || edge.to === highlight) near.add(edge.from).add(edge.to);
  }
  const small = !groups && scale < 0.32;
  const size = { width: plot.width * scale, height: plot.height * scale };
  const move = (e) => {
    const start = drag.current;
    if (!start || !e.buttons) return;
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) < 5 && !start.moved) return;
    box.current.setPointerCapture(e.pointerId);
    start.moved = true;
    box.current.scrollLeft = start.left + start.x - e.clientX;
    box.current.scrollTop = start.top + start.y - e.clientY;
  };
  return (
    <>
      <div className="rr-line rr-between net-tools">
        <div className="net-heading">
          <h2>{heading}</h2>
          <small>A → B means A depends on B</small>
          {!groups && (
            <small>{hovered ? hovered.id + ' · ' + hovered.title : 'Select a node to inspect it.'}</small>
          )}
        </div>
        <div className="rr-line">
          {toggleLayout && (
            <button ref={takeFocusBack} aria-label="Layered layout" aria-pressed={layered}
              onClick={() => { layoutPressed = true; toggleLayout(); }}>Layered</button>
          )}
          <button aria-label="Zoom out" disabled={scale <= fit} onClick={() => resize(Math.max(fit, scale / 1.5))}>
            <Minus />
          </button>
          <button onClick={() => resize(null)}>
            <Maximize />
            Fit
          </button>
          <button aria-label="Zoom in" disabled={scale >= 2} onClick={() => resize(Math.min(2, scale * 1.5))}>
            <Plus />
          </button>
          <button aria-label="Actual size" onClick={() => resize(1)}>
            {Math.round(scale * 100)}%
          </button>
        </div>
      </div>
      <div
        className="net-scroll"
        ref={box}
        role="group"
        onKeyDown={(e) => moveFocus(e, plot)}
        aria-label={label}
        onPointerDown={(e) => {
          drag.current =
            e.pointerType === 'mouse' && e.button === 0
              ? { x: e.clientX, y: e.clientY, left: box.current.scrollLeft, top: box.current.scrollTop }
              : null;
        }}
        onPointerMove={move}
        onClickCapture={(e) => {
          if (e.detail && drag.current?.moved) {
            e.stopPropagation();
            drag.current = null;
          }
        }}
      >
        <div className="net-field" style={size}>
          <svg
            aria-hidden="true"
            width={size.width}
            height={size.height}
            viewBox={'0 0 ' + plot.width + ' ' + plot.height}
          >
            <defs>
              <marker
                id={arrow}
                markerUnits="userSpaceOnUse"
                viewBox="0 0 10 10"
                markerWidth={small ? 24 : 10}
                markerHeight={small ? 24 : 10}
                refX="10"
                refY="5"
                orient="auto-start-reverse"
              >
                <path d="M0 0L10 5L0 10Z" fill="var(--accent)" />
              </marker>
            </defs>
            {plot.edges.map((e, i) => (
              <Link key={i} edge={e} {...{ highlight, groups, small, openPair, arrow }} />
            ))}
          </svg>
          {plot.nodes.map((n) => (
            <MapNode
              key={n.id}
              row={n}
              tabIndex={entry === n.id ? 0 : -1}
              setCursor={setCursor}
              singleProject={singleProject}
              {...{ scale, small, groups, choose, setPreview, setHover }}
              hovered={n.id === hover}
              active={n.id === selected}
              muted={matches ? !matches.has(n.id) : highlight && !near.has(n.id)}
            />
          ))}
        </div>
      </div>
      {preview && <GroupPreview {...{ preview, setPreview, choose }} />}
      {groups && scale < 0.57 && (
        <div className="net-group-list">
          {plot.nodes.map((n) => (
            <button key={n.id} onClick={() => choose(n.id)}>
              {n.title}
            </button>
          ))}
        </div>
      )}
    </>
  );
}

function Link({ edge, highlight, groups, small, openPair, arrow }) {
  const { points, from, to, count, state } = edge;
  const active = highlight === from || highlight === to;
  const middle = Math.floor(points.length / 2);
  const mid =
    points.length % 2
      ? points[middle]
      : { x: (points[middle].x + points[middle - 1].x) / 2, y: (points[middle].y + points[middle - 1].y) / 2 };
  // Smooth interior bends without moving the arrow endpoint or its final tangent.
  let path = 'M' + points[0].x + ',' + points[0].y;
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i],
      next = points[i + 1];
    if (edge.routed) {
      path += ' L' + p.x + ',' + p.y;
      continue;
    }
    path += ' Q' + p.x + ',' + p.y + ' ' + (p.x + next.x) / 2 + ',' + (p.y + next.y) / 2;
  }
  path += ' L' + points.at(-1).x + ',' + points.at(-1).y;
  return (
    <g opacity={highlight && !active ? 0.16 : 1}>
      <title>{to + ' depends on ' + from + (state === 'gained' ? ' · New link' : state === 'lost' ? ' · Link that ended' : '')}</title>
      <path
        d={path}
        data-link={state && state !== 'same' ? state : undefined}
        stroke={active ? 'var(--link)' : 'var(--accent)'}
        fill="none"
        strokeOpacity={active ? 1 : 0.67}
        strokeWidth={small ? 7 : (active ? 2 : 1) + Math.sqrt(count)}
        strokeLinejoin="round"
        markerStart={'url(#' + arrow + ')'}
      />
      {groups && (
        <g onClick={() => openPair(edge)} className="net-count">
          <path d={path} strokeWidth="16" fill="none" stroke="transparent" />
          <circle cx={mid.x} cy={mid.y} r={11} fill="var(--inset)" stroke="var(--accent)" />
          <text x={mid.x} y={mid.y + 4} textAnchor="middle" fontSize={12} fill="var(--link)">
            {count}
          </text>
        </g>
      )}
    </g>
  );
}

// Keep a non-color cue when Fit leaves too little space for a status line.
// The complete words are also in the accessible name and the focus/touch preview.
function StatusMark({ row }) {
  const state = saidOf(row);
  const Icon = row.uncertain || row.mark === 'absent' ? CircleHelp
    : row.cycle || row.release || state === 'BLOCKED' ? TriangleAlert
    : done(row) ? Check
    : ['IN_PROGRESS', 'PARTIAL'].includes(state) ? Clock3
    : ['PARKED', 'DEFERRED'].includes(state) ? CirclePause
    : ['KILLED', 'SUPERSEDED'].includes(state) ? Ban
    : state === 'PLANNED' ? Circle : CircleDashed;
  return <Icon className="net-status-mark" strokeWidth={2.5} aria-hidden="true" />;
}

function MapNode({ row, tabIndex, setCursor, singleProject, scale, small, groups, choose, setPreview, setHover, hovered, active, muted }) {
  const { id, title, x, y, width, height, cycle, outside, mark, markText } = row;
  const color = groups
    ? 'var(--accent)'
    : row.uncertain || saidOf(row) === 'BLOCKED'
      ? 'var(--warn)'
      : done(row)
        ? 'var(--good)'
        : ['IN_PROGRESS', 'PARTIAL'].includes(saidOf(row))
          ? 'var(--accent)'
          : 'var(--fill)';
  const code = row.workspace && row.localId?.startsWith(row.workspace + ':')
    ? row.localId
    : singleProject ? row.code ?? id : id;
  const name = groups
    ? title +
      ' · ' +
      row.members.length +
      (row.members.length === 1 ? ' item · ' : ' items · ') +
      row.internal +
      ' internal links'
    : [id, title, mark === 'absent' ? '' : graphStatus(row), markText].filter(Boolean).join(' · ');
  const compact = !small && scale < (groups ? 0.85 : 0.96);
  const showStatus = compact && !groups && height * scale >= 38;
  const stackStatus = showStatus && mark && height * scale >= 52;
  const reserved = stackStatus ? 34 : showStatus ? 24 : 8;
  const style = {
    left: (x - width / 2) * scale,
    top: (y - height / 2) * scale,
    width: compact ? width * scale : width,
    height: compact ? height * scale : height,
    transform: compact ? undefined : 'scale(' + scale + ')',
    '--lines': compact ? Math.max(1, Math.min(3, Math.floor((height * scale - reserved) / 14))) : undefined,
    '--tone': color,
  };
  function highlight(node) {
    setHover(id);
    if (!groups || clippedTitle(node)) setPreview({ node, row, feature: !groups });
  }
  function leave() {
    setHover('');
    setPreview((current) => (current?.touch ? current : null));
  }
  return (
    <button
      className={
        'net-node ' +
        (groups ? 'net-group ' : small ? 'net-tiny ' : '') +
        (compact ? 'net-compact ' : '') +
        (outside ? 'net-outside ' : '') +
        (muted ? 'net-faint' : '')
      }
      style={style}
      tabIndex={tabIndex}
      aria-label={name}
      aria-pressed={active}
      data-rm={'net-' + id}
      data-cycle={cycle || undefined}
      data-mark={mark || undefined}
      // Resizing or entering full screen can move a card under a stationary pointer.
      onPointerMove={(e) => {
        if (!hovered && !e.buttons && e.pointerType !== 'touch') highlight(e.currentTarget);
      }}
      onPointerLeave={leave}
      onFocus={(e) => {
        setCursor(id);
        if (e.currentTarget.matches(':focus-visible')) highlight(e.currentTarget);
      }}
      onBlur={leave}
      onClick={(e) => {
        const touch = e.nativeEvent.pointerType === 'touch' || e.nativeEvent.sourceCapabilities?.firesTouchEvents;
        if (touch && (small || compact && !groups || clippedTitle(e.currentTarget))) {
          setPreview({ node: e.currentTarget, row, touch: true, feature: !groups });
          return;
        }
        setPreview(null);
        choose(id);
      }}
    >
      {compact ? (
        <>
          {!groups && !showStatus && <StatusMark row={row} />}
          <strong>{title || id}</strong>
          {showStatus && <small className="net-status" data-stacked={stackStatus || undefined}>
            <StatusMark row={row} />
            <span>
              {mark && <b>{markText}</b>}
              {mark && mark !== 'absent' && <span className="net-divider"> · </span>}
              {cycle && 'Cycle · '}
              {mark !== 'absent' && graphStatus(row)}
            </span>
          </small>}
        </>
      ) : groups ? (
        <Group row={row} />
      ) : (
        small ? <StatusMark row={row} /> : (
          <>
            <strong>{title || id}</strong>
            <small className="net-code">{code}</small>
            <small>
              {cycle ? 'Cycle · ' : outside ? 'Neighbor · ' : ''}
              {mark === 'absent' ? markText : graphStatus(row)}
              {mark && mark !== 'absent' && <b> · {markText}</b>}
            </small>
          </>
        )
      )}
    </button>
  );
}

function Group({ row }) {
  const { members, title, internal } = row;
  const complete = members.filter(done).length;
  const active = members.filter((f) => ['IN_PROGRESS', 'PARTIAL'].includes(saidOf(f))).length;
  const blocked = members.filter((f) => saidOf(f) === 'BLOCKED').length;
  return (
    <>
      <strong>{title}</strong>
      <small>
        {members.length.toLocaleString()} {members.length === 1 ? 'item' : 'items'} · {internal} internal
      </small>
      <span className="rr-meter">
        {[complete, active, blocked, members.length - complete - active - blocked].map((n, i) => (
          <i key={i} style={{ flex: n }} />
        ))}
      </span>
    </>
  );
}
