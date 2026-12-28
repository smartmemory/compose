import React from 'react';

/**
 * The saved workflows of this project with their version, project and who may start or change each one (COMP-V2-GAPS-WAVE-2,
 * B-SV1; rows of contracts/stratum-specs.schema.json). What the server did not say is "unknown".
 */
const WHY = {
  'no-engine': 'the workflow engine is not installed here',
  refused: 'the engine does not accept this workflow',
  unreadable: 'the saved file cannot be read',
  'devin-refused': 'it uses Devin, which is not started in a build here. Settings says why',
  'read-only': 'Compose cannot write in the folder of the workflows',
};

export function whoWords(rule) {
  if (rule?.who === 'everyone') return 'everyone in this workspace';
  if (rule?.who === 'nobody') return WHY[rule.why] ? `nobody, ${WHY[rule.why]}` : 'nobody';
  return 'unknown';
}

/** A workflow's version for a person: its first ten characters, the whole number on hover. */
export function WorkflowVersion({ version }) {
  return version
    ? <span className="font-mono" title={version}>version {version.slice(0, 10)}</span>
    : <span>version unknown</span>;
}

const savedAt = (iso) => {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? 'saved at an unknown time' : `saved ${at.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`;
};

function Row({ row, busy, onOpen }) {
  return (
    <li data-testid={`saved-workflow-${row.name}`} className="flex flex-col gap-1 border-b border-border px-3 py-2 last:border-b-0">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <button type="button" disabled={busy} onClick={() => onOpen(row.name)} className="min-h-7 break-all text-left font-mono text-foreground underline-offset-2 hover:underline disabled:opacity-50">{row.name}</button>
        <WorkflowVersion version={row.workflowVersion} />
        <span>{row.project?.name ? `project ${row.project.name}` : 'project unknown'}</span>
        <span>{savedAt(row.updatedAt)}</span>
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        <span>May start it: {whoWords(row.access?.start)}</span>
        <span>May change it: {whoWords(row.access?.change)}</span>
      </div>
    </li>
  );
}

export default function SavedWorkflows({ rows, busy, onOpen }) {
  return (
    <section aria-label="Saved workflows" data-testid="saved-workflows" className="max-h-[45vh] shrink-0 overflow-y-auto border-b border-border text-xs text-muted-foreground">
      {rows.length === 0
        ? <p className="px-3 py-2">No workflow is saved in this project yet.</p>
        : <ul>{rows.map((row) => <Row key={row.name} row={row} busy={busy} onOpen={onOpen} />)}</ul>}
    </section>
  );
}
