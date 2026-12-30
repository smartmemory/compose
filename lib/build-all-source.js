// Build confirmations identify the inputs of each selected item.
// Each start still checks current eligibility.
import { realpathSync } from 'node:fs';
import { deriveId } from './discover-workspaces.js';
import { hash } from './roadmap-journal.js';
import { renderedSection } from './build-all-sections.js';
import { resolveFeaturesPath } from './project-paths.js';

export const SOURCE_CHANGED = 'The source or prerequisites changed. Review Build all again before starting this feature.';

// Writers refresh this bookkeeping date when they render a roadmap. Keep all
// other record fields, including task text, status, links and delivery evidence.
export function reviewedRecord(record) {
  if (!record) return record;
  const { updated, ...content } = record;
  return content;
}

// A preview covers the text the person read. After a successful build the
// writer can replace a table row with its record and sync a filed status.
// Predict that rendering from the original evidence, never from a record
// discovered during the run. The page still confirms the exact text.
function renderedVersion(record, evidence, version) {
  const description = String(record.description ?? '').replace(/\*\*/g, '').trim();
  if (evidence?.[1]) {
    const [documents, entry] = evidence;
    evidence = [documents, renderedSection(entry, record)];
  }
  return { generated: version(description, record.status, undefined, evidence),
    generatedRow: displayProof(version, record.status, evidence) };
}

// Only a generated description and PLANNED → IN_PROGRESS may vary. Source,
// record, edges, documents and authored section text stay in this proof.
function displayProof(version, status, inputs) {
  if (['PLANNED', 'IN_PROGRESS', 'PARTIAL'].includes(status)) return { status, content: version(inputs) };
}

function sameWork(before, now) {
  return Boolean(before && now && before.content === now.content &&
    (before.status === now.status || (before.status === 'PLANNED' && now.status === 'IN_PROGRESS')));
}

// Order is an input only for an implicit chain. An item added below the
// selection cannot invalidate its prefix. A policy change cannot erase it.
function orderOf(read) {
  const order = new Map();
  if (read.policy === 'legacy-order') {
    let prefix = 'legacy-order';
    for (const code of read.sequence) {
      prefix = hash([prefix, code]);
      order.set(code, prefix);
    }
  }
  return order;
}

export function bindSources(cwd, workspace, path, read, evidence, { records, places, checking } = {}) {
  const source = hash([workspace, realpathSync(cwd), realpathSync(path), resolveFeaturesPath(cwd)]);
  const versions = new Map(evidence), rendered = new Map();
  let currentRow;
  for (const row of read.entries) {
    const { code, sourceId, project, description, status, sourceStatus, recordRevision, needs } = row;
    const facts = [source, code, sourceId, project, recordRevision, needs.toSorted()];
    const version = (...display) => hash([facts, ...display]);
    const inputs = evidence?.get(code);
    const original = version(description, status, sourceStatus, inputs);
    versions.set(code, original);
    const table = recordRevision && !sourceStatus && places?.get(code)?.table;
    if (table && checking === code) currentRow = displayProof(version, status, inputs);
    const record = records?.get(code);
    if (record && !record.items?.length && record.status) {
      const predicted = renderedVersion(record, inputs, version);
      const originalRow = table ? displayProof(version, status, inputs) : undefined;
      if (originalRow || predicted.generatedRow || original !== predicted.generated) {
        rendered.set(code, { original, originalRow, ...predicted });
      }
    }
  }
  return { ...read, versions, currentRow, sweep: { order: orderOf(read), rendered, offList: new Set() } };
}

// The server supplies running after an attempt and continuation after a
// success. Both refer to the admitted plan. The client sends no overrides.
export function sourceRevision(read, row, copyOf, earlier, continuation, running = continuation) {
  const version = code => {
    const current = read.versions.get(code);
    const pair = continuation?.rendered.get(code);
    // An earlier failed attempt can leave the reviewed table in place, but
    // only completion can introduce a generated table or rewrite a section.
    if (code === row.code && read.currentRow) {
      const initial = running?.rendered.get(code);
      if (sameWork(initial?.originalRow, read.currentRow)) return initial.original;
      if (sameWork(pair?.generatedRow, read.currentRow)) return pair.original;
    }
    return pair && current === pair.generated ? pair.original : current;
  };
  // A finished prerequisite outside the roadmap was proved by its record
  // alone. A newly generated row cannot replace that proof. Eligibility is
  // checked separately. Keep the stronger proof for rows present at review.
  const proof = code => {
    const copy = copyOf(code);
    if (copy) return copy;
    if (earlier.has(code)) return 'this sweep';
    if (continuation?.offList.has(code)) {
      const visible = read.entries.find(entry => entry.code === code);
      if (visible) return visible.recordRevision;
    }
    return version(code);
  };
  const order = (continuation ?? read.sweep)?.order.get(row.code);
  return hash([order, version(row.code), copyOf(row.code), row.needs.toSorted().map(code => [code, proof(code)])]);
}

// Loose items and plain projects can have a document folder but no roadmap entry.
// A single launch never counts a prior step of a sweep as proof of completion.
export function singleSourceRevision({ cwd, code, mode, item, record, folder, documents, read, declared, copyOf }) {
  return hash(['single', realpathSync(cwd), deriveId({ root: cwd }).id, resolveFeaturesPath(cwd), code, mode,
    item, reviewedRecord(record), folder, documents, sourceRevision({ versions: read.versions }, { code, needs: declared.needs }, copyOf, new Map())]);
}

export const validRevision = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);

// Older callers can request a fresh sweep. An incomplete confirmation can never become one.
export function validRevisions(features, revisions) {
  return Array.isArray(features) && features.length > 0 && Array.isArray(revisions) && revisions.length === features.length &&
    new Set(features).size === features.length && revisions.every(validRevision);
}
