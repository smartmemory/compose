import React, { useCallback, useState } from 'react';
import { gateLabel } from '../../components/vision/constants.js';
import { gateFileNote, gateText } from '../../lib/gateFile.js';
import GateChange from '../../components/shared/GateChange.jsx';
import Refusal from '../../components/shared/Refusal.jsx';

const OUTCOMES = [
  { id: 'approve', label: 'Approve', kind: 'primary' },
  { id: 'revise', label: 'Revise', kind: 'warn' },
  { id: 'kill', label: 'Kill', kind: 'danger' },
];

export default function GatePromptSheet({ gate, item, onResolve, onClose, unavailable }) {
  const [outcome, setOutcome] = useState(null);
  const [reason, setReason] = useState('');
  const [summary, setSummary] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);

  const handleSubmit = useCallback(async (e) => {
    e?.preventDefault();
    if (unavailable || submitting) return;
    if (!outcome) {
      setError('Pick an outcome');
      return;
    }
    if (outcome === 'kill' && !reason.trim()) {
      setError('Reason is required when killing a gate');
      return;
    }
    if (outcome === 'revise' && !reason.trim()) {
      setError('Say what should change before sending the work back');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onResolve(gate.id, { outcome, reviewVersion: gate.reviewVersion, reason: reason.trim(), summary: summary.trim() });
      onClose?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }, [gate, outcome, reason, summary, onResolve, onClose, unavailable, submitting]);

  return (
    <div className="m-sheet-backdrop" data-testid="mobile-gate-sheet" onClick={submitting ? undefined : onClose}>
      <div className="m-sheet" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="m-sheet-header">
          <div className="m-sheet-title">Resolve gate</div>
          <div className="m-sheet-subtitle">{gateLabel(gate, item)}</div>
        </div>

        <form onSubmit={handleSubmit} className="m-sheet-body">
          {unavailable && <p role="alert">{unavailable}</p>}
          {gate.reviewVersion && <p>Review version · {gate.reviewVersion.slice(0,12)}</p>}
          {gate.summary && <p>{gate.summary}</p>}
          {gateFileNote(gate) && <p data-testid="mobile-gate-file-note">{gateFileNote(gate)}</p>}
          <GateChange gate={gate} pages={false} />
          {gateText(gate) && <details>
            <summary>View artifact</summary>
            <pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{gateText(gate)}</pre>
          </details>}
          <div className="m-sheet-outcomes" role="radiogroup" aria-label="Outcome">
            {OUTCOMES.map((o) => (
              <button
                key={o.id}
                type="button"
                role="radio"
                aria-checked={outcome === o.id}
                disabled={submitting}
                className={`m-btn m-btn-${o.kind} ${outcome === o.id ? 'm-btn-active' : ''}`}
                data-testid={`mobile-gate-outcome-${o.id}`}
                onClick={() => setOutcome(o.id)}
              >
                {o.label}
              </button>
            ))}
          </div>

          <label className="m-field">
            <span className="m-field-label">
              Reason {outcome === 'kill' || outcome === 'revise' ? '(required)' : '(optional)'}
            </span>
            <textarea
              className="m-textarea"
              data-testid="mobile-gate-reason"
              value={reason}
              disabled={submitting}
              onChange={(e) => setReason(e.target.value)}
              rows={2}
            />
          </label>

          <label className="m-field">
            <span className="m-field-label">Summary (optional)</span>
            <textarea
              className="m-textarea"
              data-testid="mobile-gate-summary"
              value={summary}
              disabled={submitting}
              onChange={(e) => setSummary(e.target.value)}
              rows={2}
            />
          </label>

          {error && <div className="m-agent-card-error"><Refusal text={error} /></div>}

          <div className="m-sheet-actions">
            <button
              type="button"
              className="m-btn m-btn-sm"
              onClick={onClose}
              disabled={submitting}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="m-btn m-btn-primary m-btn-sm"
              disabled={submitting || !outcome || !!unavailable}
              data-testid="mobile-gate-submit"
            >
              {submitting ? 'Submitting…' : 'Submit'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
