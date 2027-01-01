// An append-only history inside the saved baseline. Each version keeps its own settings and decisions.
import { realpathSync } from 'node:fs';
import { applyRecordOps, listRecords, recordsDataDir, RecordsError } from './records.js';
import { fingerprint } from './work-contracts.js';
import { readBuildRecords } from './build-history.js';
import { buildIndex } from './learning-build.js';
import { baselineProof,compareTrial } from './trial-measurement.js';
import { eventSchema, presentTrial, trialCommand, trialState, trialTexts } from './trial-contract.js';

const conflict = () => Object.assign(Error('This comparison has changed. Refresh lesson history and check the current version.'),{status:409});
const invalid = () => Object.assign(Error('Check the required details, dates and limits for this correction.'),{status:400});
const recordOf = (records,mark) => records.find(r => r.id === 'learning:'+mark && r.state === 'open');
const indexOf = dataDir => buildIndex(readBuildRecords(dataDir,{limit:Infinity}));

/** Include only the exact verified target. A missing historical text cannot become a new proposal by accident. */
export function withTrials(sample,record,history,builds,now) {
  const base = {...sample,...trialTexts(history,sample),incomplete:history.issues.length > 0};
  const trials = [];
  let previous = base.digest;
  for (const raw of record.data.entries ?? []) {
    const {digest,...e} = eventSchema.parse(raw);
    const c = e.command;
    if (e.mark !== c.mark || e.previous !== previous || digest !== fingerprint(e)) throw conflict();
    previous = digest;
    const last = trials.at(-1);
    if (c.action === 'propose-trial') {
      if (c.baseline !== base.mark || (last?.mark ?? null) !== c.previous || !e.proof) throw conflict();
      if (last) Object.assign(last,{state:'replaced',replacedAt:e.at});
      const candidate = base.targets.find(t => t.revisionId === c.revisionId);
      const target = candidate && fingerprint(candidate) === e.target ? candidate : null;
      trials.push({mark:c.mark,at:e.at,baseline:base.mark,settings:c.settings,target,proof:e.proof,
        previous:c.previous,history:[],state:'proposed',replacedAt:null,measurement:null});
    } else {
      if (!last || last.mark !== c.trial) throw conflict();
      last.history.push({decision:c.decision,reason:c.reason,at:e.at,by:'human'});
      last.state = trialState(c.decision);
    }
  }
  const presented = trials.reverse().map(t => {
    // A trial measures from its last approval until the next decision or the version that replaced it.
    const approval = t.history.findLastIndex(h => h.decision === 'approve');
    const stop = t.history[approval + 1]?.at ?? t.replacedAt;
    if (approval >= 0) t.measurement = compareTrial(t,base,history,builds(),stop ? Date.parse(stop) : now);
    const {proof,...view} = t;
    return presentTrial(view,base,now);
  });
  return {...base,trials:presented,head:previous};
}

export function trialIndex(dataDir) {
  let builds;
  return () => builds ??= indexOf(dataDir);
}

/** Check request identity before repeating an interrupted save. */
function replay(records,command) {
  const found = records.flatMap(r => r.data?.entries?.filter(e => e.mark === command.mark) ?? []);
  if (!found.length) return false;
  if (found.length !== 1 || fingerprint(found[0].command) !== fingerprint(command)) throw conflict();
  return true;
}

function validatedEvent(command,base,dir) {
  const at = new Date().toISOString();
  const current = base.trials[0];
  const data = {at,command,previous:base.head,mark:command.mark,proof:null,target:null};
  if (command.seen !== (current?.digest ?? base.digest)) throw conflict();
  if (command.action === 'propose-trial') {
    if ((current?.mark ?? null) !== command.previous || (current && !current.allowed.includes('revise'))) throw conflict();
    if (command.settings.reviewOn <= at.slice(0,10)) throw invalid();
    const target = base.targets.find(t => t.revisionId === command.revisionId);
    if (command.revisionId && !target) throw conflict();
    data.target = target ? fingerprint(target) : null;
    data.proof = baselineProof(base,indexOf(dir));
  } else if (command.trial !== current?.mark || !current.allowed.includes(command.decision)) throw conflict();
  return eventSchema.parse({...data,digest:fingerprint(data)});
}

/** Desktop human changes only. No Stratum mutation, policy write or permission to deliver a text. */
export async function changeTrial(workspace,body,readHistory) {
  const parsed = trialCommand.safeParse(body);
  if (!parsed.success) throw invalid();
  const command = parsed.data;
  const dir = recordsDataDir({root:realpathSync(workspace)});
  const records = () => listRecords(dir,{kind:'learning'});
  const receipt = {mark:command.mark,seen:command.seen};
  const history = await readHistory(workspace);
  const saved = history.learning?.saved ?? [];
  const base = saved.find(s => command.action === 'propose-trial' ? s.mark === command.baseline :
    s.trials.some(t => t.mark === command.trial));
  if (!base || !recordOf(records(),base.mark)) throw conflict();
  if (replay(records(),command)) return receipt;
  const entry = validatedEvent(command,base,dir);
  const check = row => {
    if (row.kind !== 'learning' || row.state !== 'open' || row.keys?.digest !== base.digest ||
        (row.data.entries?.at(-1)?.digest ?? row.keys.digest) !== base.head) throw conflict();
  };
  try {
    applyRecordOps(dir,[{op:'append',id:'learning:'+base.mark,entry,check}]);
  } catch (error) {
    if (error instanceof RecordsError && error.code === 'exists' && replay(records(),command)) return receipt;
    throw error;
  }
  return receipt;
}
