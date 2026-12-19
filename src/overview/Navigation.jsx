// Shared by the Overview and room frames, both in the rail and in the narrow-screen drawer.
import React from 'react';
import {
  Activity, BookOpen, Boxes, CalendarDays, CircleHelp, ClipboardCheck, FolderOpen, Gauge, GitFork,
  Hammer, Inbox, Layers, LayoutGrid, Lightbulb, ListChecks, Map, Settings,
} from 'lucide-react';
import {
  GEAR_VIEW, OVERVIEW_PAGE_LABELS, PROJECT_ROOMS, ROOMS, ROOM_BLURBS, roomEntryView, roomViews,
} from '../../lib/view-keys.js';

const pages = { home: LayoutGrid, work: Layers, plan: GitFork, review: Inbox, capacity: Gauge, queue: ListChecks };
const icons = {
  day: CalendarDays, home: FolderOpen, ideas: Lightbulb, roadmap: Map, build: Hammer, review: ClipboardCheck,
  fleet: Activity, library: BookOpen, settings: Settings,
};
const project = ROOMS.filter((room) => PROJECT_ROOMS.includes(room.key));
const tools = ROOMS.filter((room) => room.key !== 'day' && !PROJECT_ROOMS.includes(room.key));

export function Navigation({
  page, current = page, go, data, show, filter, plan = [], onNavigate, onOpenRooms, closeDrawer = () => {},
  shell, availability = shell?.availability,
}) {
  const leave = (fn) => () => {
    closeDrawer();
    fn();
  };
  const roomButton = ({ key, label }) => {
    const Icon = icons[key] ?? Boxes;
    const last = shell?.lastByRoom?.[key];
    const disabled = key !== GEAR_VIEW && !roomViews(key, availability, last).length;
    const view = key === GEAR_VIEW ? key : roomEntryView(key, availability, last);
    return (
      <button
        key={key}
        data-testid={key === 'day' ? 'overview-nav-day' : 'overview-room-' + key}
        aria-current={current === 'room-' + key ? 'page' : undefined}
        title={disabled ? 'Not available in this project' : ROOM_BLURBS[key]}
        disabled={disabled}
        onClick={leave(() => onNavigate(view))}
      >
        <Icon />
        {label}
      </button>
    );
  };
  return (
    <>
      <nav aria-label="Workspace">
        <h3>Workspace</h3>
        {Object.entries(pages).map(([key, Icon]) => (
          <button
            key={key}
            data-testid={'overview-nav-' + key}
            aria-current={key === current ? 'page' : undefined}
            onClick={leave(() => (key === 'work' ? filter('all') : go(key)))}
          >
            <Icon />
            {OVERVIEW_PAGE_LABELS[key]}
            {key === 'plan' && plan.length > 0 && <b>{plan.length}</b>}
            {key === 'review' && !!data?.decisions?.length && <b>{data.decisions.length}</b>}
          </button>
        ))}
        {onNavigate && roomButton(ROOMS.find((r) => r.key === 'day'))}
      </nav>
      {onNavigate && (
        <nav aria-label="Project">
          <h3>Project</h3>
          {project.map(roomButton)}
        </nav>
      )}
      {(onNavigate || onOpenRooms) && (
        <nav aria-label="Tools">
          <h3>Tools</h3>
          {onNavigate && tools.map(roomButton)}
          {onNavigate && roomButton({ key: GEAR_VIEW, label: 'Settings' })}
          {onOpenRooms && (
            <button data-testid="overview-nav-rooms" onClick={leave(onOpenRooms)}>
              <Boxes />
              All rooms
            </button>
          )}
        </nav>
      )}
      {data && (
        <button className="help" onClick={() => show({ kind: 'About this view' })}>
          <CircleHelp />
          Reading this view
        </button>
      )}
    </>
  );
}
