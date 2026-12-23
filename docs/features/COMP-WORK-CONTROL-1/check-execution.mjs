// Run from any working directory with node. Schema and registry checks, then refusals by a
// disabled and by an unauthorized host in a disposable workspace. Nothing is written there.
import assert from 'node:assert/strict';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir,userInfo} from 'node:os';
import {join} from 'node:path';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import {commandKind} from '../../../lib/work-contracts.js';
import {openLocalWork} from '../../../lib/work-control-host.js';
import {workService} from '../../../lib/work-service.js';

const ajv = new Ajv({strict:true, ownProperties:true});
addFormats(ajv);
for (const name of ['assignment','execution']) {
  ajv.addSchema(JSON.parse(readFileSync(new URL(name+'-contract.json', import.meta.url))));
}
const root = 'urn:compose:execution:1';
const validate = ajv.getSchema(root);
const commandOnly = ajv.getSchema(root+'#/definitions/command');
const subject = {workspace:'test',project:'app',work:'work-1'};
const context = {subject,request:'request-1',baseVersion:1,idempotencyKey:'one',actor:'operator'};
const attempt = {assignment:'compile',revision:1,attempt:'try-1'};
const proof = {locator:'report-1',sha256:'a'.repeat(64)};
const targets = {client:'a'.repeat(40),core:'b'.repeat(40)};
const scope = {work:subject,step:'merge'};
const accepted = {...targets,client:'c'.repeat(40)};
const result = {status:'succeeded',code:'merged',evidence:proof,reason:'verified',landed:targets.core,remoteEvidence:proof};
const merge = Object.fromEntries(Object.keys(targets).map(repo=>[repo,{
  destination:'refs/heads/main',expectedBase:'d'.repeat(40),tree:'e'.repeat(40)
}]));
const request = {op:'request_execution',class:'security',lane:'example',targets,input:proof,merge};
const provenance = {actor:'worker',job:'job-1',session:'session-1',model:'model-1',source:proof};
const review = {op:'record_review',reviewed:targets,trees:targets,report:proof,verdict:'pass',
  reviewer:provenance,findings:{HIGH:0,MEDIUM:0,LOW:0,items:[]}};
const owner = {op:'owner_instruction',targets,instruction:proof,findings:['finding-1'],mergedTests:proof,
  provenance:{channel:'compose-ui',recorder:'owner',source:proof}};
const observation = {op:'observe_decision',requestEvent:'req',verdict:'allow',reasonCode:'ready',
  tool:'observer',toolVersion:'1',observedAt:'2026-12-20T00:00:00Z',evidence:proof};
const delta = {op:'accept_change',reviewEvent:'review-1',reviewed:targets,accepted,reason:'Checked fix'};
const urgent = {op:'urgent_security',targets,toolFailure:proof,localPass:proof,securityReviewEvent:'review-1'};
const wrap = (action, step='merge') => ({context,change:{op:'execution',step,action,
  ...(action.op==='request_execution'?{assignment:attempt.assignment,revision:attempt.revision}:{attempt})}});
const commands = [
  {context,change:{op:'stop',scope,reason:'Pause this merge'}},
  {context,change:{op:'clear_stop',scope,stopEvent:'stop-1',reason:'Resolved'}},
  ...[{workspace:'test'},{workspace:'test',lane:'one'},{workspace:'test',class:'security'},
      {work:subject,repositories:['core']}].map(scope=>({context,change:{op:'stop',scope,reason:'Freeze'}})),
  ...['build','test','review','deploy'].map(step=>wrap({op:'request_execution',class:'ordinary',lane:'example',input:proof},step)),
  ...[request,delta,urgent,
    review,owner,observation,
    {op:'record_authorship',authored:targets,author:provenance},
    {op:'accept_findings',reviewEvent:'review-1',findings:['finding-1'],targets,reason:'Checked'},
    {op:'paperwork_due',targets,owed:'File receipt',responsible:'lead'},
    {op:'clear_refusal',refusalEvent:'failed-1',reason:'Resolved'},
    {op:'clear_refusal',refusalEvent:'failed-1',reason:'Resolved',override:{nonce:'a'.repeat(32),approvedAt:'2026-12-22T00:00:00Z',signature:'armored'}},
    {op:'observe_outcome',requestEvent:'req',repository:'core',result},
    {op:'claim_dispatch',decisionEvent:'decision',repository:'core'},
    {op:'report_outcome',claimEvent:'claim-1',result},
    ...['reconcile','correct_outcome'].map(op=>({op,claimEvent:'claim-1',priorEvent:'report-1',result,reason:'Verified remote'}))
  ].map(action=>wrap(action))
];
for (const command of commands) {
  assert.ok(commandOnly(command),ajv.errorsText(commandOnly.errors));
  assert.ok(validate(command));
  assert.equal(commandKind(command),'execution');
}
const rule = {class:'security',step:'merge',reviewPolicy:{timing:'before_merge',
  blockingSeverities:['HIGH'],leadAcceptsUpTo:'MEDIUM',reviewerConstraints:['non_author','different_model']},
  exceptions:['urgent_security'],
  retryable:['conflict'],sticky:['owner-word'],retryLimit:1};
const binding = {requestEvent:'req',evaluatedVersion:2,bundleId:'bundle',workflowRevision:'rev',policy:proof};
const receipt = {...context,operationDigest:proof.sha256,at:'2026-12-20T00:00:00Z',version:2,event:'req',outcome:'applied',reason:'Filed'};
delete receipt.baseVersion;
const record = {receipt,entry:wrap(request),issuedAttempt:attempt};
const evaluation = {...binding,subject,rule,facts:[record]};
const decision = {...binding,evidenceEvents:['req'],verdict:'hold',reasonCode:'missing-review',reason:'Review required'};
const answer = {receipt:{...receipt,event:'evaluation',version:3},entry:decision};
const comparison = {receipt,entry:{requestEvent:'req',observedEvent:'tool',decisionEvent:'evaluation',
  classification:'explained',correctionRef:proof}};
const internal = [rule,record,evaluation,answer,comparison,{receipt,entry:{
  requestEvent:'req',evaluatedVersion:2,verdict:'hold',reason:'Missing policy',failure:proof
}}];
for (const row of internal) {
  assert.ok(validate(row),ajv.errorsText(validate.errors));
  assert.equal(commandOnly(row),false);
  assert.throws(()=>commandKind(row),/Invalid|unknown operation/);
}
const bad = [
  wrap({op:'clear_refusal',refusalEvent:'failed-1',reason:'Resolved',override:{nonce:'a'.repeat(32),approvedAt:'2026-12-22T00:00:00Z'}}),
  {...wrap(request),actor:'owner'}, wrap({...request,targets:{}}),wrap({...request,targets:undefined}),
  wrap({...request,targets:{app:'main'}}),wrap({...request,targets:{'../app':targets.core}}),
  wrap({...delta,reviewEvent:undefined}),wrap({...delta,reviewed:undefined}),wrap({...delta,accepted:undefined}),
  wrap({...urgent,localPass:undefined}),wrap({...urgent,securityReviewEvent:undefined}),
  wrap({op:'record_review',reviewed:targets,verdict:'pass',report:{...proof,sha256:'short'}}),
  {context,change:{op:'clear_stop',scope,reason:'go'}},wrap({op:'claim_dispatch',repository:'core'}),
  wrap({op:'report_outcome',result}),wrap({op:'correct_outcome',claimEvent:'a',result,reason:'fix'}),
  {...rule,retryLimit:-1},{...rule,exceptions:['skip_stop']},wrap(decision),{...answer,entry:{...decision,policy:undefined}},
  {...record,receipt:{...receipt,version:-1}}, {...rule,trustedOwnerRelays:['']},
  {...answer,entry:{...decision,reasonCode:undefined}},
  wrap({...request,merge:undefined}),wrap({...request,merge:{core:{...merge.core,expectedBase:undefined}}}),
  wrap({...request,merge:{core:{...merge.core,tree:undefined}}}),wrap({...review,trees:undefined}),
  wrap({...review,findings:undefined}),wrap({...review,reviewer:undefined}),
  wrap({op:'record_authorship',authored:targets,author:{...provenance,session:undefined}}),
  wrap({...observation,toolVersion:undefined}),{receipt,entry:{...comparison.entry,correctionRef:undefined}},
  {context,change:{op:'stop',scope:{},reason:'hold'}},
  wrap({op:'report_outcome',claimEvent:'claim-1',result:{...result,remoteEvidence:undefined}}),
  wrap({op:'report_outcome',claimEvent:'claim-1',result:{...result,landed:undefined}}),
  wrap({op:'report_outcome',claimEvent:'claim-1',result:{...result,status:'failed'}}),
  wrap({...owner,provenance:undefined}),{...wrap(request),change:{...wrap(request).change,attempt}},
  {receipt,entry:wrap(request)}, {...rule,reviewPolicy:undefined}
];
for (const row of bad) {
  assert.equal(validate(row),false, JSON.stringify(row));
  assert.throws(()=>commandKind(row),/Invalid|unknown operation/,JSON.stringify(row));
}
// A valid command is still not a permission. A host that did not opt in refuses it, and so
// does one that did when the account holds no execution authority.
const host = realpathSync(mkdtempSync(join(tmpdir(),'compose-check-')));
try {
  const dir = join(host,'.compose/data/work-control'), {workspace,project} = subject;
  mkdirSync(dir,{recursive:true});
  writeFileSync(join(host,'.compose/compose.json'),JSON.stringify({workspaceId:workspace,project:{name:project,lanes:[],modules:[]}}));
  const policy = execution => writeFileSync(join(dir,'policy.json'),JSON.stringify({workspace,project,controller:'compose',policyRevision:'1',maxMinutes:30,
    accounts:{[userInfo().username]:'operator'},participants:{operator:{roles:['request','execute'],routeRevision:'1'}},execution}));
  const refused = (execution,why) => {
    policy(execution);
    for (const command of commands) {
      const {override} = command.change.action ?? {};
      assert.throws(()=>workService(host,'submit',{command}),override&&execution?.enabled?/./:why);
      assert.throws(()=>openLocalWork(host).execute(command),/not permitted on the assignment path/);
      assert.throws(()=>openLocalWork(host).relay(command));
    }
  };
  refused(undefined,/not enabled at this host/);
  assert.equal(existsSync(join(dir,'events.jsonl')),false);
  refused({enabled:true,mode:'production',workflow:'release'},/Unknown execution mode/);
  refused({enabled:true,mode:'shadow',workflow:'release',lanes:['example'],authority:{},sessions:[]},/No execution authority/);
  const rows = existsSync(join(dir,'events.jsonl'))?readFileSync(join(dir,'events.jsonl'),'utf8').trim().split('\n').map(JSON.parse):[];
  assert.ok(rows.every(row=>row.command.service),'only refused overrides are on record');
} finally { rmSync(host,{recursive:true,force:true}); }
// Draft-07 cannot compare two arrays for overlap. This is a required semantic rule check.
const validRule = candidate => ajv.getSchema(root+'#/definitions/rule')(candidate) &&
  candidate.retryable.every(code => !candidate.sticky.includes(code));
assert.ok(validRule(rule));
assert.equal(validRule({...rule,sticky:['conflict']}),false);
console.log(commands.length,'commands,',internal.length,'internal shapes,',bad.length,
  'invalid shapes and conflicting policy codes checked. Every command is recognized and refused without host opt in and authority.');
