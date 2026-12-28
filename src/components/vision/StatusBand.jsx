/**
 * StatusBand.jsx — COMP-OBS-STATUS region ① sticky band.
 *
 * B4: 32px sticky band (top: 0, z-index: 30) rendering the situational
 * status sentence for the feature bound to an agent session. Renders
 * nothing when no feature is bound (COMP-AUDIT-18). Click toggles a
 * 200px detail panel below the band.
 *
 * v1 constraints:
 *   - cta is always null — NO CTA element rendered
 *   - sentence only in the band
 *   - expansion panel shows pending_gates, drift_alerts, open_loops_count, gate_load_24h
 *
 * Props:
 *   featureCode {string|null}       — currently-selected feature code
 *   snapshot    {StatusSnapshot|null} — snapshot object (from store or REST)
 *   source      {'focus'|'session'|null} — where the feature came from (COMP-AUDIT-17); named in the band
 */
import React, { useState, useCallback } from 'react';
import { formatExpansionPanel } from './statusBandLogic.js';
import { useVisionStore } from './useVisionStore.js';

export default function StatusBand({ featureCode, snapshot, source = null }) {
  const [expanded, setExpanded] = useState(false);
  const building = useVisionStore((s) => [s.activeBuild, ...(s.otherBuilds ?? [])]
    .some((build) => build?.featureCode === featureCode && build.status === 'running'));

  const handleClick = useCallback(() => {
    setExpanded(prev => !prev);
  }, []);

  // COMP-AUDIT-18: no feature, no band (the 32px goes back to the view).
  if (!featureCode) return null;

  const status = snapshot?.sentence ?? `${featureCode}: loading status…`;
  const sentence = building ? `A build is running. ${status}` : status;
  const panelRows = formatExpansionPanel(snapshot);

  return (
    <>
      {/* Status band — 32px sticky */}
      <div
        data-status-band
        onClick={handleClick}
        style={{
          position: 'sticky',
          top: '0px',
          zIndex: 30,
          height: '32px',
          minHeight: '32px',
          maxHeight: '32px',
          cursor: 'pointer',
          display: 'flex',
          alignItems: 'center',
          paddingLeft: '12px',
          paddingRight: '12px',
          userSelect: 'none',
          overflow: 'hidden',
        }}
        className="w-full bg-background/95 backdrop-blur-sm border-b border-border/30 text-sm text-foreground/80"
        title={sentence}
        aria-expanded={expanded}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') handleClick(); }}
      >
        <span
          style={{
            overflow: 'hidden',
            whiteSpace: 'nowrap',
            textOverflow: 'ellipsis',
            flex: 1,
          }}
        >
          {source && (
            <span data-status-source style={{ opacity: 0.6, marginRight: 8 }}>
              {source === 'focus' ? 'Focused:' : 'Agent session:'}
            </span>
          )}
          {sentence}
        </span>
        <span
          style={{ marginLeft: 8, opacity: 0.5, fontSize: 10 }}
          aria-hidden="true"
        >
          {expanded ? '▲' : '▼'}
        </span>
      </div>

      {/* Expansion panel — absolutely positioned below the band */}
      {expanded && (
        <div
          data-status-band-expansion
          style={{
            position: 'relative',
            width: '100%',
            zIndex: 29,
            maxHeight: 200,
            overflowY: 'auto',
          }}
          className="bg-background/98 border-b border-border/50 text-xs text-foreground/70"
        >
          <div style={{ padding: '8px 12px' }}>
            {panelRows.length === 0 ? (
              <span className="text-muted-foreground">No details available.</span>
            ) : (
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <tbody>
                  {panelRows.map((row, i) => (
                    <tr key={i}>
                      <td
                        style={{ paddingRight: 16, paddingBottom: 2, fontWeight: 500, whiteSpace: 'nowrap' }}
                        className="text-foreground/60"
                      >
                        {row.label}
                      </td>
                      <td style={{ paddingBottom: 2 }}>
                        {String(row.value)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
      {/* NOTE: v1 — cta is always null; no CTA element is rendered here.
          If CTA support is added in a future version, it MUST be gated on
          a shipped routing/anchor system. See design.md Decision 2. */}
    </>
  );
}
