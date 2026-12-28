/** Rewrite.jsx — COMP-EFFORTS-UNFOLD-1 (N4): children re-mount with a short fade when the line changed in the last payload. */
export default function Rewrite({ changeId = 0, children, className = '' }) {
  return <span key={changeId} data-rewrite={changeId ? 'true' : undefined} className={(changeId ? 'first-rewrite ' : '') + className}>{children}</span>;
}
