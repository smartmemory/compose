// A single registry feeds both the wide rail and the compact suite menu.
import React from 'react';
import { CircleHelp, Inbox } from 'lucide-react';
import { GEAR_VIEW, ROOM_BLURBS, roomViews } from '../../lib/view-keys.js';
import { destinations, atDestination, enterDestination, useSuiteSearch } from './destinations.js';
import { personalReading } from './monitor/personal.js';
import { useRoomDecisions } from './RoomDecisions.jsx';

export function Navigation(props) {
  const reading = useRoomDecisions();
  const { data } = props;
  const personal = data && personalReading(data, props.approvals, props.error);
  const waiting = personal ? personal.count : reading?.count;
  const partial = personal ? personal.partial : !!props.error || reading?.partial;
  const checking = props.checkingDecisions || personal?.checking || reading?.loading;
  return <NavigationLinks {...props} waiting={waiting} partial={partial} checking={checking} />;
}

function PendingDecisions({ count, partial, go, current }) {
  return (
    <button type="button" className="suite-decisions" onClick={() => go('review')}
      data-testid="overview-nav-review" aria-current={current === 'review' ? 'page' : undefined}>
      <Inbox aria-hidden="true" />
      {count ? <>Decisions waiting <b>{count}</b>{partial && <span>Partial</span>}</> : partial ? 'Decisions unavailable' : 'Checking decisions'}
    </button>
  );
}

function NavigationLinks({
  waiting, partial, checking, page, current = page, go, data, show, filter, plan = [], onNavigate, onOpenRooms, closeDrawer = () => {},
  shell, reader, drawer = false, availability = shell?.availability, activeView, workspaceId = shell?.workspaceId,
}) {
  const params = new URLSearchParams(useSuiteSearch());
  const counts = { plan: plan.length, review: waiting };
  // Keep the same button mounted as the initial reading turns into a waiting count.
  const pinned = !drawer && Boolean(counts.review || partial || checking);
  const matches = item => reader && item.view === 'roadmap-map'
    ? reader.tab === item.tab : atDestination(item, activeView, params);
  const specific = destinations.some(group => group.items.some(matches));
  const visible = item => item.action ? onOpenRooms : item.page || onNavigate;
  function button(item) {
    const { page: target, room, view, icon: Icon, label, action } = item;
    const last = shell?.lastByRoom?.[room];
    const disabled = room ? room !== GEAR_VIEW && !roomViews(room, availability, last).length :
      view === 'roadmap-map' && !workspaceId;
    const here = target ? current === target : !specific && room && current === 'room-' + room;
    const location = matches(item);
    const id = room && room !== 'day' ? 'room-' + room : 'nav-' + (target || room || action || item.tab || view);
    function open() {
      closeDrawer();
      if (action) return onOpenRooms();
      if (target) return target === 'work' ? filter('all') : go(target);
      if (room === 'roadmap' && reader && !reader.view) {
        return activeView === 'roadmap-map' ? reader.openEntry() : onNavigate('roadmap-map');
      }
      enterDestination(item, { ...shell, availability, workspaceId }, onNavigate, activeView);
    }
    return (
      <button key={id} type="button" data-testid={'overview-' + id} disabled={disabled}
        aria-current={location ? 'location' : here ? 'page' : undefined}
        title={disabled ? 'Not available in this project' : ROOM_BLURBS[room] ?? label} onClick={open}>
        <Icon aria-hidden="true" />
        {label}
        {!!counts[target] && <b>{counts[target]}</b>}
        {target === 'review' && partial && <span>{waiting ? 'Partial' : 'Unavailable'}</span>}
      </button>
    );
  }
  return (
    <>
      <div className="suite-brand" aria-hidden="true">
        <svg width="22" height="18" viewBox="0 0 22 18" fill="none" stroke="currentColor" strokeWidth="2.25">
          <path d="M21 2H9a7 7 0 0 0 0 14h12" /><path d="M8 9h11" stroke="var(--done)" />
        </svg>Compose
      </div>
      {pinned && <PendingDecisions count={counts.review} partial={partial} current={current} go={go} />}
      {destinations.map(({ group, items }) => {
        const links = items.filter(item => visible(item) && !(pinned && item.page === 'review'));
        return links.length ? (
          <nav key={group} aria-label={group} className="suite-group">
            <h3>{group}</h3>
            {links.map(button)}
          </nav>
        ) : null;
      })}
      {data && (
        <button className="help" onClick={() => show({ kind: 'About this view' })}>
          <CircleHelp />Reading this view
        </button>
      )}
    </>
  );
}
