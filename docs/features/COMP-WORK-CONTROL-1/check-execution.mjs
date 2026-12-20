// Run from any working directory with node. Draft schema checks only, no service writes.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import {commandKind} from '../../../lib/work-contracts.js';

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
const result = {status:'succeeded',code:'merged',evidence:proof,reason:'verified',landed:targets.core};
const request = {op:'request_execution',class:'security',targets,input:proof};
const delta = {op:'accept_change',reviewEvent:'review-1',reviewed:targets,accepted,reason:'Checked fix'};
const urgent = {op:'urgent_security',targets,toolFailure:proof,localPass:proof,securityReviewEvent:'review-1'};
const wrap = (action, step='merge') => ({context,change:{op:'execution',attempt,step,action}});
const commands = [
  {context,change:{op:'stop',scope,reason:'Pause this merge'}},
  {context,change:{op:'clear_stop',scope,stopEvent:'stop-1',reason:'Resolved'}},
  ...['build','test','review','deploy'].map(step=>wrap({op:'request_execution',class:'ordinary',input:proof},step)),
  ...[request,delta,urgent,
    {op:'record_review',reviewed:targets,report:proof,verdict:'pass'},
    {op:'owner_instruction',targets,instruction:proof,findings:['finding-1'],mergedTests:proof},
    {op:'paperwork_due',targets,owed:'File receipt',responsible:'lead'},
    {op:'clear_refusal',refusalEvent:'failed-1',reason:'Resolved'},
    {op:'observe_outcome',requestEvent:'req',repository:'core',result},
    {op:'claim_dispatch',decisionEvent:'decision',repository:'core'},
    {op:'report_outcome',claimEvent:'claim-1',result},
    ...['reconcile','correct_outcome'].map(op=>({op,claimEvent:'claim-1',priorEvent:'report-1',result,reason:'Verified remote'}))
  ].map(action=>wrap(action))
];
for (const command of commands) {
  assert.ok(commandOnly(command),ajv.errorsText(commandOnly.errors));
  assert.ok(validate(command));
  assert.throws(()=>commandKind(command), /unknown operation/);
}
const rule = {class:'security',step:'merge',reviewRequired:true,exceptions:['urgent_security'],
  retryable:['conflict'],sticky:['owner-word'],retryLimit:1};
const binding = {requestEvent:'req',evaluatedVersion:2,bundleId:'bundle',workflowRevision:'rev',policy:proof};
const receipt = {...context,operationDigest:proof.sha256,at:'2026-12-20T00:00:00Z',version:2,event:'req',outcome:'applied',reason:'Filed'};
delete receipt.baseVersion;
const record = {receipt,entry:wrap(request)};
const evaluation = {...binding,subject,rule,facts:[record]};
const decision = {...binding,evidenceEvents:['req'],verdict:'hold',reason:'Review required'};
const answer = {receipt:{...receipt,event:'evaluation',version:3},entry:decision};
for (const row of [rule,record,evaluation,answer]) {
  assert.ok(validate(row),ajv.errorsText(validate.errors));
  assert.equal(commandOnly(row),false);
}
const bad = [
  {...wrap(request),actor:'owner'}, wrap({...request,targets:{}}),wrap({...request,targets:undefined}),
  wrap({...request,targets:{app:'main'}}),wrap({...request,targets:{'../app':targets.core}}),
  wrap({...delta,reviewEvent:undefined}),wrap({...delta,reviewed:undefined}),wrap({...delta,accepted:undefined}),
  wrap({...urgent,localPass:undefined}),wrap({...urgent,securityReviewEvent:undefined}),
  wrap({op:'record_review',reviewed:targets,verdict:'pass',report:{...proof,sha256:'short'}}),
  {context,change:{op:'clear_stop',scope,reason:'go'}},wrap({op:'claim_dispatch',repository:'core'}),
  wrap({op:'report_outcome',result}),wrap({op:'correct_outcome',claimEvent:'a',result,reason:'fix'}),
  {...rule,retryLimit:-1},{...rule,exceptions:['skip_stop']},wrap(decision),{...answer,entry:{...decision,policy:undefined}},
  {...record,receipt:{...receipt,version:-1}}
];
for (const row of bad) assert.equal(validate(row),false, JSON.stringify(row));
console.log(commands.length,'draft commands, 4 internal shapes and',bad.length,'invalid inputs checked. Live command registry unchanged.');
