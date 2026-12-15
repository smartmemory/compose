import React, { useState, useEffect, useRef } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  Boxes,
  ChevronRight,
  CircleHelp,
  Clock,
  Folder,
  GitFork,
  Layers,
  LayoutGrid,
  ListChecks,
  Menu,
  Moon,
  RefreshCw,
  Search,
  Sun,
  X,
  Gauge,
  Inbox,
} from 'lucide-react';
import { ROOMS, VIEW_LABELS } from '../../lib/view-keys.js';
import { Attention, Efforts, EffortDetail, Detail } from './Work.jsx';
import { Capacity, Queue } from './Capacity.jsx';
import { PathView } from './Paths.jsx';
import { matches, stamp } from './model.js';

const pages = {
  home: ['Overview', LayoutGrid],
  work: ['Work', Layers],
  plan: ['Dependencies', GitFork],
  review: ['Decisions', Inbox],
  capacity: ['Capacity', Gauge],
  queue: ['Queue', ListChecks],
  rooms: ['All rooms', Boxes],
};
const roomLink = (key, offline) => (offline ? 'http://127.0.0.1:5195/' : '/') + '?view=' + key;

export function Overview({ data, refresh, busy, error }) {
  const [page, setPage] = useState('home');
  const [mode, setMode] = useState(() => {
    try {
      return localStorage.getItem('compose:previewTheme') || 'dark';
    } catch {
      return 'dark';
    }
  });
  const [stack, setStack] = useState([]);
  const [state, setState] = useState('all');
  const [focus, choose] = useState('');
  const [plan, setPlan] = useState([]);
  const show = (layer) => setStack((old) => [...old, layer]);
  const open = (item, parent) =>
    show(parent ? { kind: 'Step', p: item, e: parent } : { kind: 'Effort', e: item });
  const go = (next) => {
    setStack([]);
    setPage(next);
    window.scrollTo(0, 0);
  };
  const filter = (value) => {
    setState(value);
    go('work');
  };
  const toggle = (id) => setPlan((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));
  const theme = () => {
    const next = mode === 'dark' ? 'light' : 'dark';
    setMode(next);
    try {
      localStorage.setItem('compose:previewTheme', next);
    } catch {}
  };
  const props = {
    page,
    data,
    refresh,
    busy,
    error,
    theme,
    mode,
    open,
    show,
    go,
    state,
    filter,
    focus,
    choose,
    plan,
    toggle,
    offline: !refresh,
  };
  useEffect(() => {
    function key(e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setStack([{ kind: 'Search' }]);
      }
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  return (
    <div className={'app ' + mode}>
      <aside>
        <Navigation {...props} />
      </aside>
      <div className="workspace">
        <Header {...props} />
        <main>
          <div className="title">
            <h1>{pages[page][0]}</h1>
            {page === 'home' && <Attention {...props} />}
          </div>
          {error && (
            <p className="caution" role="alert">
              {error} Showing the reading from {stamp(data.asOf)}.
            </p>
          )}
          {!!data.missing.length && <p className="caution">Incomplete sources · {data.missing.join(', ')}</p>}
          <Content {...props} />
        </main>
      </div>
      {!!stack.length && <Drawer {...props} stack={stack} setStack={setStack} />}
    </div>
  );
}

function Navigation({ page, go, data, open, show, filter, plan }) {
  return (
    <>
      <div className="brand">
        <svg width="25" height="25" viewBox="0 0 26 26" fill="currentColor" aria-hidden="true">
          {[10, 16, 22].map((w, i) => (
            <rect key={w} x="2" y={3 + 7 * i} width={w} height="4.6" rx="2" />
          ))}
        </svg>
        Compose
      </div>
      <nav aria-label="Workspace">
        {Object.entries(pages).map(([key, [title, Icon]]) => (
          <button
            key={key}
            aria-current={key === page ? 'page' : undefined}
            onClick={() => (key === 'work' ? filter('all') : go(key))}
          >
            <Icon />
            {title}
            {key === 'plan' && plan.length > 0 && <b>{plan.length}</b>}
            {key === 'review' && !!data.decisions?.length && <b>{data.decisions.length}</b>}
          </button>
        ))}
      </nav>
      <nav aria-label="Work areas" className="areas">
        <h3>Work areas</h3>
        {data.efforts
          .filter((e) => e.kind === 'block')
          .map((e) => (
            <button key={e.id} title={e.name} onClick={() => open(e)}>
              <Folder />
              <span>{e.name}</span>
            </button>
          ))}
      </nav>
      <button className="help" onClick={() => show({ kind: 'About this view' })}>
        <CircleHelp />
        Reading this view
      </button>
    </>
  );
}

function Header({ data, mode, theme, refresh, busy, show, offline }) {
  return (
    <header>
      <button className="menu" aria-label="Navigation" onClick={() => show({ kind: 'Navigation' })}>
        <Menu />
      </button>
      <strong>{data.workspace}</strong>
      <ChevronRight className="sep" />
      <button className="search" onClick={() => show({ kind: 'Search' })} aria-label="Search work">
        <Search />
        <span>Find work</span>
        <kbd>⌘ K</kbd>
      </button>
      <span className="stamp" title={stamp(data.asOf)}>
        <Clock />
        {offline ? 'Snapshot' : 'Read'} · {stamp(data.asOf)}
      </span>
      {refresh && (
        <button title="Refresh data" aria-label="Refresh data" disabled={busy} onClick={refresh}>
          <RefreshCw className={busy ? 'spin' : ''} />
        </button>
      )}
      <button aria-label="Switch theme" title="Switch theme" onClick={theme}>
        {mode === 'dark' ? <Sun /> : <Moon />}
      </button>
    </header>
  );
}

function Content(props) {
  const { page, data, offline } = props;
  if (page === 'home')
    return (
      <>
        <div className="split">
          <Efforts {...props} compact />
          <Capacity {...props} compact />
        </div>
        <PathView {...props} compact />
      </>
    );
  if (page === 'work') return <Efforts {...props} />;
  if (page === 'capacity')
    return (
      <div className="narrow">
        <Capacity {...props} />
      </div>
    );
  if (page === 'queue') return <Queue data={data} />;
  if (page === 'plan') return <PathView {...props} />;
  if (page === 'review')
    return (
      <section className="narrow">
        <p>
          {data.decisions == null
            ? 'Decision feed unavailable'
            : data.decisions.length
              ? 'Waiting for your answer'
              : 'No decisions waiting at this reading.'}
        </p>
        {data.decisions?.map((q, i) => (
          <p key={i}>{q}</p>
        ))}
        <p className="muted">Held work can still require a fix or a review by someone else.</p>
        <a href={roomLink('first', offline)}>
          Answer in Compose <ArrowUpRight />
        </a>
      </section>
    );
  return (
    <>
      <p className="muted">
        Open the original Compose tools. Availability depends on the local installation.
      </p>
      <div className="rooms">
        {[...ROOMS, { label: 'Preferences', views: ['settings'] }].map((room) => (
          <section key={room.label}>
            <h2>{room.label}</h2>
            {room.views.map((v) => (
              <a key={v} href={roomLink(v, offline)} target="_blank" rel="noreferrer">
                {VIEW_LABELS[v]}
                <ArrowUpRight />
              </a>
            ))}
          </section>
        ))}
      </div>
    </>
  );
}

function Drawer(props) {
  const { stack, setStack } = props;
  const layer = stack.at(-1);
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  useEffect(() => {
    ref.current.scrollTop = 0;
    (
      ref.current.querySelector('.drawer>div:not([hidden]) input') || ref.current.querySelector('.close')
    )?.focus();
  }, [stack]);
  return (
    <dialog
      ref={ref}
      aria-label={layer.kind}
      onCancel={(e) => {
        e.preventDefault();
        setStack([]);
      }}
      onClick={(e) => {
        if (e.target === ref.current) setStack([]);
      }}
    >
      <div className="drawer">
        <div className="pair">
          {stack.length > 1 ? (
            <button className="ghost" onClick={() => setStack(stack.slice(0, -1))}>
              <ArrowLeft />
              Back
            </button>
          ) : (
            <h3>{layer.kind === 'Effort' ? '' : layer.kind}</h3>
          )}
          <button className="close" aria-label="Close" onClick={() => setStack([])}>
            <X />
          </button>
        </div>
        {stack.map((l, i) => (
          <div key={i} hidden={i !== stack.length - 1}>
            {l.kind === 'Navigation' && <Navigation {...props} />}
            {l.kind === 'Search' && <Find {...props} />}
            {l.kind === 'Step' && <Detail {...props} {...l} />}
            {l.kind === 'Effort' && (
              <EffortDetail
                {...props}
                e={l.e}
                choose={(id) => {
                  props.choose(id);
                  props.go('plan');
                }}
              />
            )}
            {l.kind === 'About this view' && (
              <>
                <h2>Reading this view</h2>
                <p>
                  Work in focus follows the first five efforts in the Compose feed. A held effort may include
                  steps still in progress. Decisions are requests addressed to you.
                </p>
                <p>
                  Arrows connect recorded prerequisites to the steps they unlock. Ready means next in an
                  effort. Cadence checks whether a job can actually launch.
                </p>
                <p>
                  {props.offline
                    ? 'This is a saved reading. Links to Compose need your local app.'
                    : 'Use Refresh for a new reading. This preview only reads your workspace.'}{' '}
                  A draft plan lasts until this tab reloads.
                </p>
              </>
            )}
          </div>
        ))}
      </div>
    </dialog>
  );
}

function Find({ data, open }) {
  const [q, search] = useState('');
  const hits = data.efforts.flatMap((e) => [
    ...(matches(q, e.id, e.name) ? [{ e }] : []),
    ...(q.trim()
      ? e.pieces.filter((p) => matches(q, p.id, p.name, p.unit, p.text)).map((p) => ({ p, e }))
      : []),
  ]);
  return (
    <>
      <label className="field">
        <Search />
        <input
          autoFocus
          value={q}
          onChange={(e) => search(e.target.value)}
          placeholder="Search efforts, step names and IDs"
          aria-label="Search terms"
        />
      </label>
      <p className="muted">
        {hits.length
          ? hits.length + ' matches' + (hits.length > 50 ? ' · showing first 50' : '')
          : 'No match. Try a shorter name or ID.'}
      </p>
      {hits.slice(0, 50).map(({ e, p }) => (
        <button className="result" key={e.id + (p?.id || '')} onClick={() => (p ? open(p, e) : open(e))}>
          {p?.name || e.name}
          <small>{p?.unit || p?.id || e.id}</small>
        </button>
      ))}
    </>
  );
}
