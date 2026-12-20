import { useEffect, useId, useMemo, useState } from 'react';
import { roomScope, roomSelection, scopeLabel, withoutSelection } from './subappHost.js';

/**
 * COMP-SUBAPP-HOST-1: a room's view of the host. `scope` is the selection field the room filters by (null: nothing to
 * filter); the chip's × clears it for this room only (the selection itself, and the other rooms, keep it), and a new
 * selection shows the filter again. `host` is what the room's provider gets: the host, or the host with nothing selected.
 */
export function useHostScope(host, room) {
  const selection = useMemo(() => roomSelection(host?.selection, room), [host?.selection, room]);
  const scope = roomScope(selection, room);
  const key = scope ? `${scope.key}:${scope.value}` : null;
  const [clearedKey, setClearedKey] = useState(null);
  // A changed selection shows its filter again, so a re-selected feature is not still cleared.
  useEffect(() => { setClearedKey((k) => (k === key ? k : null)); }, [key]);
  const cleared = key !== null && clearedKey === key;
  const scoped = useMemo(() => {
    if (!host) return host;
    return cleared ? withoutSelection(host) : { ...host, selection };
  }, [host, selection, cleared]);
  return {
    scope,
    cleared,
    host: scoped,
    chip: <HostScopeChip scope={scope} cleared={cleared} onClear={() => setClearedKey(key)} onRestore={() => setClearedKey(null)} />,
  };
}

/** `filtered to <feature> ×`, or after a clear a one-click way back (`show <feature> only`); nothing with no scope. */
export function HostScopeChip({ scope, cleared, onClear, onRestore }) {
  const labelId = useId();
  if (!scope) return null;
  const label = scopeLabel(scope);
  // Reuse one native button so keyboard focus survives both transitions.
  return (
    <button
      type="button"
      data-testid={cleared ? 'host-scope-restore' : 'host-scope-chip'}
      aria-label={cleared ? undefined : 'Clear the filter'}
      aria-describedby={cleared ? undefined : labelId}
      title={cleared ? label : 'Show everything in this view'}
      onClick={cleared ? onRestore : onClear}
      className={'inline-flex min-h-7 min-w-0 max-w-full items-center gap-1 rounded-full border px-2 text-xs focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary ' +
        (cleared ? 'border-border text-muted-foreground hover:text-foreground' : 'border-primary/40 bg-primary/10 font-mono')}
    >
      <span id={labelId} className="[overflow-wrap:anywhere]">
        {cleared ? 'show ' + label.replace(/^filtered to /, '') + ' only' : label}
      </span>
      {!cleared && <span aria-hidden="true">×</span>}
    </button>
  );
}
