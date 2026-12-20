import { useEffect, useRef } from 'react';
import { CTX_RED, DISK_RED_GB, ctxLevel, smPanel } from './fleetLogic.js';

// Use the same fleet sample as the strip. Other panels can poll independently.
export default function FleetWarning({ warning, fleet, close }) {
  const region = useRef(null);
  useEffect(() => { region.current?.focus(); }, [warning]);
  const disk = warning.source === 'fleet:disk';
  const panel = smPanel(fleet?.data, disk ? 'df' : 'sessions');
  const free = panel?.value?.free_gb;
  const rows = Array.isArray(panel?.value) ? panel.value : null;
  const unavailable = disk ? !Number.isFinite(free) : !rows;
  const hot = rows?.filter(s => ctxLevel(s?.ctx) === 'red') ?? [];
  const partial = fleet?.error || panel?.error;
  const sampled = Date.parse(fleet?.data?.generated);
  const dismiss = () => {
    const trigger = document.getElementById(warning.source);
    close();
    (trigger ?? document.querySelector('[data-testid="notify-chip"]'))?.focus();
  };
  return (
    <section tabIndex={-1} ref={region} aria-label="Fleet warning" data-testid="fleet-warning"
      className="p-3 border-b border-border text-xs space-y-1 max-h-[40vh] overflow-auto [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-1"
      onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); dismiss(); } }}>
      <button type="button" className="float-right underline ml-2" onClick={dismiss}>Close reading</button>
      <h3 className="font-semibold">{disk ? 'Disk space' : 'Session context'} · {warning.label}</h3>
      <div className="text-muted-foreground">Fleet · {disk ? 'Disk' : 'Sessions'} · {Number.isFinite(sampled) ? new Date(sampled).toLocaleString() : 'Sample time unknown'}</div>
      {unavailable ? <p role="status">Source unavailable. The warning cannot be rechecked.</p> : <>
        {partial && <p role="status">Last known reading. Refresh incomplete.</p>}
        {disk ? <p>{free} GB free · warning below {DISK_RED_GB} GB</p> : <>
          <p>Warning at {CTX_RED.toLocaleString()} context tokens</p>
          {hot.length ? <ul>{hot.map((s, i) => <li key={i}>
            {s.name || s.session_id || 'Unnamed session'} · {s.ctx.toLocaleString()} tokens{s.seat && ` · seat ${s.seat}`}
          </li>)}</ul> : <p>No session in this sample reaches the threshold.</p>}
        </>}
      </>}
    </section>
  );
}
