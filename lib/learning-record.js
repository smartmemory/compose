// Frozen samples use the project's existing locked record store. No text, routing or Stratum mutation.
import { realpathSync } from 'node:fs';
import { z } from 'zod';
import { listRecords, openRecord, recordsDataDir, RecordsError } from './records.js';
import { fingerprint } from './work-contracts.js';
import { trialIndex, withTrials } from './learning-trials.js';
import { sampleCounts } from './sample-counts.js';
import { freezeSchema, learningSamples, sampleSchema } from './learning-samples.js';

const KIND = 'learning';
const savedSchema = sampleSchema.extend({
  schema:z.literal('compose.learning.v1'), mark:freezeSchema.shape.mark,
  source:freezeSchema.shape.source, exclusions:freezeSchema.shape.exclusions,
});
const recordId = mark => 'learning:' + mark;
const conflict = 'The results or selection changed. Refresh lesson history and check the comparison.';
class Refusal extends Error {
  constructor(status,message) { super(message); this.status=status; }
}

/** Add the same project-owned evidence to the existing HTTP, CLI and MCP reading. */
export function learningHistory(root, history) {
  let dataDir;
  try {
    dataDir = recordsDataDir({root});
    const available = history.issues.length ? [] : learningSamples(history,root);
    const current = new Set(available.map(s => s.source));
    const builds = trialIndex(dataDir);
    const now = Date.now();
    const saved = listRecords(dataDir,{kind:KIND}).filter(r => r.state !== 'void')
      .map(r => withTrials(readSample(root,r,current),r,history,builds,now)).reverse();
    return { available, saved, incomplete:history.issues.length > 0 };
  } catch (error) {
    if (error instanceof RecordsError && error.code === 'workspace') return undefined;
    console.warn('[learning] Saved comparisons or source totals could not be verified.');
    return { unavailable:true };
  }
}

/** A saved sample must still be intact, even when Stratum has received more outcomes. */
function readSample(root,record,current) {
  const {entries,...raw} = record.data;
  const data = savedSchema.parse(raw);
  const {schema, mark, source, exclusions, ...sample} = data;
  if (record.id !== recordId(mark) || record.keys?.digest !== fingerprint(data) ||
      source !== fingerprint({workspace:root,sample})) throw Error('Comparison changed');
  return { ...data, digest:record.keys.digest, at:record.created_at, current:current.has(source), counts:sampleCounts(sample.rows,exclusions) };
}

/** Persist exactly the member rows a person saw. A repeated identical request survives a lost reply. */
export async function freezeSample(workspace, body, readHistory) {
  const parsed = freezeSchema.safeParse(body);
  if (!parsed.success) throw new Refusal(400,'Select a step and give a reason for each excluded run.');
  const {mark,source,revisionId,stepId,exclusions} = parsed.data;
  const root = realpathSync(workspace);
  const dataDir = recordsDataDir({root});
  const id = recordId(mark);
  const receipt = {mark,source};
  const replay = () => {
    const saved = listRecords(dataDir,{kind:KIND}).find(r => r.id === id);
    if (!saved) return false;
    if (saved.state === 'void') throw new Refusal(409,conflict);
    const r = readSample(root,saved,new Set());
    if (r.source !== source || r.revisionId !== revisionId || r.stepId !== stepId ||
        fingerprint(r.exclusions) !== fingerprint(exclusions)) throw new Refusal(409,conflict);
    return true;
  };
  if (replay()) return receipt;
  const history = await readHistory(root);
  const sample = history.learning?.available?.find(s =>
    s.source === source && s.revisionId === revisionId && s.stepId === stepId);
  if (!sample || exclusions.some(e => !sample.rows.some(row => row.runId === e.runId))) {
    if (replay()) return receipt;
    throw new Refusal(409,conflict);
  }
  const data = savedSchema.parse({...sample,schema:'compose.learning.v1',mark,exclusions});
  try {
    openRecord(dataDir,{id,kind:KIND,title:'Saved lesson comparison',data,
      keys:{revision:revisionId,digest:fingerprint(data)},by:'human',why:'Saved before measuring later work'});
    return receipt;
  } catch (error) {
    if (error instanceof RecordsError && error.code === 'exists' && replay()) return receipt;
    throw error;
  }
}
