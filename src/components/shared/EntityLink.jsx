/**
 * EntityLink — COMP-COCKPIT-8 shared inline link for cross-view entity jumps.
 *
 * Props:
 *   kind      {string}  one of 'item' | 'feature' | 'gate' | 'view', or (COMP-UI-LINKS-2) 'unit' (COMP-USABILITY-S4: the unit's
 *                       record panel where you are, or the Cadence room when the setting `ui.unit_link_opens` is 'board'), 'session'
 *                       (Fleet room, by session name), 'file' (a repo doc path, opened in the wiki), or
 *                       (COMP-INBOX-LOCAL-FILE-LINKS-1) 'localfile' (an absolute home-dir path, opened on the Mac by the server)
 *   id        {string}  entity id passed to the navigation callback
 *   label     {node}    visible text (defaults to id)
 *   className {string}  extra classes merged onto the element
 *   title     {string}  tooltip; when the link degrades to text it carries the reason (`noTarget` or a generic one)
 *
 * Navigation callbacks come from NavigationContext (provided by App.jsx).
 * When no provider is mounted, the callback for `kind` is missing, or the
 * provider's canNavigate(kind, id) says the target is unresolvable (stale
 * gate id, unknown feature code), the link degrades to a plain muted <span>
 * so consumers (tests, mobile) never crash and never show dead blue links.
 * A throwing navigation callback is swallowed: the link is a convenience
 * jump, never a load-bearing action. A `localfile` callback may return a
 * promise of the open-path reply: a `rejected` reply's reason becomes the
 * link's title, so a refusal is visible without a toast.
 */
import React from 'react';
import { cn } from '@/lib/utils.js';
import { useNavigation } from '@/lib/navigation.jsx';
import { entityParts, isSafeRepoPath, isSafeLocalPath } from '@/lib/entityParts.js';

const KIND_TO_CALLBACK = {
  item: 'openItem',
  feature: 'openFeature',
  gate: 'openGate',
  view: 'openView',
  unit: 'openRoom',
  step: 'openRoom',
  session: 'openRoom',
  file: 'openFile',
  localfile: 'openLocalFile',
};

/**
 * COMP-USABILITY-S4-UNITS-OPEN-WHERE-YOU-ARE: true when a unit link opens the record panel where you are (`nav.openUnit`, the
 * shell's one open-unit door, which writes `unit=<id>`): the setting is not 'board' and a panel host is mounted. Otherwise
 * the link keeps the old jump to the Cadence board.
 */
export function unitOpensPanel(nav) {
  return nav?.unitLinkOpens !== 'board' && typeof nav?.openUnit === 'function';
}

/** The navigation callback a kind calls (a unit's depends on where unit links open). */
function callbackName(nav, kind) {
  return kind === 'unit' && unitOpensPanel(nav) ? 'openUnit' : KIND_TO_CALLBACK[kind];
}

/** The tooltip a `localfile` link carries until a refusal replaces it. */
export const LOCALFILE_TITLE = 'open on this Mac';

// The call each kind makes. Room kinds file a focus (roomFocus.js) the target room applies when it opens.
const CALL = {
  unit: (h, id, nav) => (unitOpensPanel(nav) ? h(id) : h('cadence', { kind: 'unit', id })),
  // a Stratum step: id is `<run id>#<step id>` (a flow's run id is its flow id)
  step: (h, id) => h('stratum', { kind: 'step', runId: id.slice(0, id.indexOf('#')), stepId: id.slice(id.indexOf('#') + 1) }),
  session: (h, id) => h('fleet', { kind: 'session', name: id }),
};

/** Whether a click on a document opens it: in the Wiki, or, while the Wiki is off, in the shell's own reader (A14-F2). */
export function canOpenFile(nav, path) {
  if (typeof nav?.canNavigate !== 'function' || nav.canNavigate('file', path)) return true;
  return nav.readsDocument?.(path) === true;
}

/** Whether `nav` can open `kind`/`id` right now: the callback exists, the id is well formed, and the provider does not call the target stale or its room unavailable. The one question every link path asks. */
export function canOpenEntity(nav, kind, id) {
  const cb = nav?.[callbackName(nav, kind)];
  if (typeof cb !== 'function' || !id) return false;
  if (kind === 'unit' && unitOpensPanel(nav)) return typeof id === 'string'; // the panel needs no room: the record read says what it finds
  if (kind === 'file' && !isSafeRepoPath(id)) return false;
  if (kind === 'localfile' && !isSafeLocalPath(id)) return false;
  if (kind === 'file') return canOpenFile(nav, id);
  return typeof nav.canNavigate === 'function' ? nav.canNavigate(kind, id) : true;
}

/** Why a link that cannot open is text: shown as its tooltip. */
export function noTargetReason(nav, kind, id) {
  if (typeof nav?.[callbackName(nav, kind)] !== 'function') return 'No link here: this view has no place to open it';
  if (kind === 'file' && !isSafeRepoPath(id)) return `${id} is not a repo document path, so it cannot be opened`;
  if (kind === 'localfile' && !isSafeLocalPath(id)) return `${id} is not a path under a home folder, so it cannot be opened`;
  if (kind === 'unit') return `The Cadence room is not available here, so unit ${id} cannot be opened`;
  if (kind === 'step') return `The Stratum room is not available here, so step ${id} cannot be opened`;
  if (kind === 'file') return `The Wiki tab is not available here, so ${id} cannot be opened`;
  return `No ${kind} named ${id} to open`;
}

/** Opens `kind`/`id` through `nav` (the same call EntityLink makes). Best-effort: a throwing callback is swallowed. */
export function openEntity(nav, kind, id) {
  try { (CALL[kind] ?? ((h, i) => h(i)))(nav[callbackName(nav, kind)], id, nav); } catch { /* a vanished target must not crash the view */ }
}

export default function EntityLink({ kind, id, label, className, title }) {
  const nav = useNavigation();
  const text = label ?? id;
  const handler = nav?.[callbackName(nav, kind)];
  const [refusal, setRefusal] = React.useState(null);

  if (!canOpenEntity(nav, kind, id)) { // providers without canNavigate keep the old optimistic behavior
    return (
      <span
        className={cn('text-[11px] font-mono text-muted-foreground', className)}
        title={title ?? noTargetReason(nav, kind, id)}
        data-no-target=""
      >
        {text}
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        try {
          const out = (CALL[kind] ?? ((h, i) => h(i)))(handler, id, nav);
          if (kind === 'localfile' && typeof out?.then === 'function') {
            out.then((r) => setRefusal(r?.status === 'rejected' ? `not opened: ${r.reason ?? 'rejected'}` : null), () => setRefusal('not opened: the open request failed'));
          }
        } catch {
          // Navigation is best-effort — a vanished target must not crash the view.
        }
      }}
      title={refusal ?? title ?? (kind === 'localfile' ? LOCALFILE_TITLE : undefined)}
      data-refused={refusal ? '' : undefined}
      data-entity-kind={kind}
      className={cn('text-[11px] font-mono text-blue-400 hover:underline focus-visible:underline focus-visible:outline focus-visible:outline-1 focus-visible:outline-blue-400 cursor-pointer text-left', className)}
    >
      {text}
    </button>
  );
}

/**
 * COMP-UI-LINKS-2: free text with its feature codes and repo paths as EntityLinks. A token the navigation context cannot resolve
 * (no provider, unknown feature code, no file handler) stays plain text, unstyled: prose never grows dead links.
 */
export function LinkedText({ text, className }) {
  const nav = useNavigation();
  const parts = entityParts(text);
  if (!nav || parts.length === 0) return <>{text}</>;
  const ok = (kind, value) => canOpenEntity(nav, kind, value);
  return (
    <>
      {parts.map((p, i) => (p.kind !== 'text' && ok(p.kind, p.value)
        ? <EntityLink key={i} kind={p.kind} id={p.value} className={cn('text-[length:inherit]', className)} />
        : <React.Fragment key={i}>{p.value}</React.Fragment>))}
    </>
  );
}
