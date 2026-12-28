import React from 'react';

/**
 * FinishedDesignChoice: the design a person asked for is finished. They open it or start a new one, and nothing happens before that.
 *
 * Props:
 *   choice    { scope, featureCode, completedAt }
 *   onOpen, onStart, onCancel
 */
const BUTTON = 'px-2 py-1 text-[11px] rounded border border-border text-foreground hover:bg-muted disabled:opacity-50 transition-colors';

export default function FinishedDesignChoice({ choice, onOpen, onStart, onCancel, disabled, className = '' }) {
  const day = choice.completedAt && new Date(choice.completedAt).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
  return (
    <div role="group" aria-label="This design is finished" className={`px-3 py-2 text-[11px] bg-muted border-border text-left ${className}`}>
      <p className="text-foreground">
        The design of {choice.featureCode || 'the product'} is complete{day ? ` since ${day}` : ''}. Open it, or start a new one. The finished one is then kept under "Earlier designs".
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button onClick={onOpen} disabled={disabled} className={BUTTON}>Open the finished design</button>
        <button onClick={onStart} disabled={disabled} className={BUTTON}>Start a new design</button>
        <button onClick={onCancel} className={BUTTON}>Cancel</button>
      </div>
    </div>
  );
}
