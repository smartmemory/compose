// COMP-WORK-CONTROL-1 · Exercise the public tools over the actual stdio server in disposable workspaces.
import { generateKeyPairSync } from 'node:crypto'
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { connectForTest } from './helpers/connect-for-test.js';

const review = { work: 'W', description: 'Check citations', participant: 'reader', criteria: ['Cite lines'], input: 'brief' };

// Give the host account request authority independently of any session profile.
function workspace(parent, workspaceId, phaseScopedTools = false) {
  const root = join(parent, workspaceId);
  const dir = join(root, '.compose/data/work-control');
  mkdirSync(dir, { recursive: true });
  const config = { workspaceId, project: { name: 'app', modules: [], lanes: [] }, capabilities: { phaseScopedTools } };
  writeFileSync(join(root, '.compose/compose.json'), JSON.stringify(config));
  writeFileSync(join(root, 'brief'), 'Review ' + workspaceId);
  writeFileSync(join(dir, 'policy.json'), JSON.stringify({
    workspace: workspaceId, project: 'app', controller: 'compose', policyRevision: '1', maxMinutes: 30,
    accounts: { [userInfo().username]: 'lead' },
    participants: { lead: { roles: ['request', 'verify'], routeRevision: 'l' }, reader: { reviewPublicKey: generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'pem'}), roles: ['review'], routeRevision: 'r' } },
  }));
  return { root, journal: join(dir, 'events.jsonl') };
}

// Start a new process for each session. A restart must see the original journal and no ambient tokens.
async function session(t, parent, root, profile = 'orchestrator') {
  const client = new Client({ name: 'test-work-control', version: '1' });
  t.after(() => client.close());
  const transport = new StdioClientTransport({
    command: process.execPath, cwd: parent, args: [resolve(import.meta.dirname, '../server/compose-mcp.js')],
    env: { HOME: parent, PATH: process.env.PATH, COMPOSE_TARGET: root, COMPOSE_SESSION_PROFILE: profile }, stderr: 'pipe',
  });
  await connectForTest(t, client, transport);
  const call = async (name, args, refused = false) => {
    const result = await client.callTool({ name, arguments: args });
    const text = result.content[0].text;
    assert.equal(Boolean(result.isError), refused, name + ': ' + text);
    return refused ? text : JSON.parse(text);
  };
  return { client, call, tools: (await client.listTools()).tools.map(tool => tool.name) };
}

test('prepare, submit and recover a single scoped receipt via MCP and CLI', { timeout: 75_000 }, async t => {
  const parent = mkdtempSync(join(tmpdir(), 'test_work_mcp_'));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  const a = workspace(parent, 'test-app');
  // Anchor discovery at the fixture even if TMPDIR sits inside another workspace.
  mkdirSync(join(parent, '.git'));
  const b = workspace(parent, 'test-other');
  const { client, call, tools } = await session(t, parent, a.root);
  for (const name of ['work_prepare', 'work_submit', 'work_status', 'add_roadmap_entry']) assert.ok(tools.includes(name), name);
  const partial = await call('work_prepare', { work: 'W', description: review.description });
  assert.equal(partial.command, null);
  assert.ok(partial.missing.includes('input'));
  for (const extra of [{ root: b.root }, { actor: 'reader' }, { folder: '../test-other' }]) {
    await call('work_prepare', { ...review, ...extra }, true);
  }
  const { command, previewDigest } = await call('work_prepare', review);
  assert.equal(command.context.actor, 'lead');
  assert.equal(command.context.subject.work, review.work);
  assert.equal(command.change.permission, 'review');
  assert.equal(command.change.input.locator, review.input);
  assert.equal(command.context.subject.workspace, 'test-app');
  assert.equal(command.change.deliverable, review.description);
  await call('work_submit', { command, previewDigest: '0'.repeat(64) }, true);
  assert.equal(existsSync(a.journal), false);
  const submission = { command, previewDigest };
  const { receipt } = await call('work_submit', submission);
  assert.equal(receipt.version, 1);
  assert.equal(receipt.idempotencyKey, command.context.idempotencyKey);
  await client.close();

  const restarted = await session(t, parent, a.root);
  const query = { work: review.work, idempotencyKey: command.context.idempotencyKey };
  const status = await restarted.call('work_status', query);
  assert.deepEqual(status.receipt, receipt);
  assert.equal(status.view.state, 'offered');
  assert.equal(status.view.history.length, 1);
  assert.equal(status.view.history[0].evidence, review.input);
  assert.equal((await restarted.call('work_status', { ...query, idempotencyKey: 'unknown' })).receipt, null);
  assert.deepEqual((await restarted.call('work_submit', submission)).receipt, receipt);
  const altered = { ...command, change: { ...command.change, deliverable: 'Something else' } };
  await restarted.call('work_submit', { command: altered, previewDigest }, true);
  assert.equal(readFileSync(a.journal, 'utf8').trim().split('\n').length, 1);
  const cli = spawnSync(process.execPath, ['bin/compose.js', 'work-control', 'status', '--root', a.root],
    { env: { HOME: parent, PATH: process.env.PATH }, encoding: 'utf8', input: JSON.stringify(query) });
  assert.equal(cli.status, 0, cli.stderr);
  assert.deepEqual(JSON.parse(cli.stdout).receipt, receipt);
  await restarted.call('set_workspace', { workspaceId: 'test-other' });
  assert.equal((await restarted.call('work_status', query)).version, 0);
  await restarted.call('work_submit', submission, true);
  rmSync(join(b.root, '.compose/data/work-control/policy.json'));
  assert.match(await restarted.call('work_status', query, true), /disabled/i);
  assert.equal(existsSync(b.journal), false);
  assert.equal(existsSync(join(a.root, 'ROADMAP.md')), false);
});

for (const [profile, enabled] of [['implementer', false], ['reviewer', true]]) {
  test(profile + ' can inspect status but cannot prepare or submit, even by direct call', { timeout: 75_000 }, async t => {
    const parent = mkdtempSync(join(tmpdir(), 'test_work_mcp_'));
    t.after(() => rmSync(parent, { recursive: true, force: true }));
    const { root, journal } = workspace(parent, 'test-app', enabled);
    const { tools, call } = await session(t, parent, root, profile);
    assert.ok(tools.includes('work_status'));
    assert.equal((await call('work_status', { work: review.work })).version, 0);
    for (const name of ['work_prepare', 'work_submit']) {
      assert.ok(!tools.includes(name));
      assert.match(await call(name, review, true), /PHASE_TOOL_DENIED/);
    }
    assert.equal(existsSync(journal), false);
  });
}

test('MCP advertises intake, files once and retrieves the same record through CLI after restart', {timeout:75_000}, async t=>{
  const parent=mkdtempSync(join(tmpdir(),'test_work_intake_mcp_'))
  t.after(()=>rmSync(parent,{recursive:true,force:true}))
  const {root,journal}=workspace(parent,'test-app')
  const policyFile=join(root,'.compose/data/work-control/policy.json')
  const policy=JSON.parse(readFileSync(policyFile))
  policy.participants.lead.roles.push('file')
  writeFileSync(policyFile,JSON.stringify(policy))
  const {client,call}=await session(t,parent,root)
  const advertised=(await client.listTools()).tools
  const props=name=>advertised.find(tool=>tool.name===name).inputSchema.properties
  assert.ok(props('work_prepare').mode)
  assert.ok(props('work_status').query)
  const input={mode:'intake',description:'Audit the release guide',work:'W-25',
    standaloneReason:'Quarterly review',deliverable:'Notes',criteria:['Check references']}
  const {command,previewDigest}=await call('work_prepare',input)
  const {receipt}=await call('work_submit',{command,previewDigest})
  await client.close()
  const restarted=await session(t,parent,root)
  const search=await restarted.call('work_status',{query:'release'})
  assert.equal(search.matches[0].state,'filed')
  const args={work:'W-25',idempotencyKey:command.context.idempotencyKey}
  const cli=spawnSync(process.execPath,['bin/compose.js','work-control','status','--root',root],
    {env:{HOME:parent,PATH:process.env.PATH},encoding:'utf8',input:JSON.stringify(args)})
  assert.equal(cli.status,0,cli.stderr)
  const read=JSON.parse(cli.stdout)
  assert.deepEqual(read.receipt,receipt)
  assert.deepEqual(read,await restarted.call('work_status',args))
  assert.equal((await restarted.call('work_prepare',input)).existing.work,input.work)
  assert.deepEqual((await restarted.call('work_submit',{command,previewDigest})).receipt,receipt)
  assert.equal(readFileSync(journal,'utf8').trim().split('\n').length,1)
  assert.equal(existsSync(join(root,'ROADMAP.md')),false)
})

test('a private relationship preview survives MCP restart, CLI applies once and MCP reads back',async t=>{
  const parent=mkdtempSync(join(tmpdir(),'test_work_link_mcp_'))
  t.after(()=>rmSync(parent,{recursive:true,force:true}))
  const {root}=workspace(parent,'test-app')
  const file=join(root,'.compose/data/work-control/policy.json')
  const policy=JSON.parse(readFileSync(file))
  policy.participants.lead.roles.push('file','link')
  writeFileSync(file,JSON.stringify(policy))
  const first=await session(t,parent,root)
  const {command,previewDigest}=await first.call('work_prepare',{mode:'intake',description:'Check notes',work:'W1',
    deliverable:'Findings',standaloneReason:'Routine review',criteria:['Cite the source']})
  await first.call('work_submit',{command,previewDigest})
  const edge={kind:'standalone',reason:'Routine review'}
  const preview=await first.call('work_submit',{relationship:{work:'W1',baseVersion:1,reason:'Confirmed',edits:[{op:'add',value:edge}]}})
  await first.client.close()
  policy.grants=[{id:'approved',operation:'apply',actor:'lead',previewDigest:preview.detail.previewDigest,
    expires:new Date(Date.now()+60000).toISOString()}]
  writeFileSync(file,JSON.stringify(policy))
  preview.command.change.authorization='approved'
  const body={command:preview.command}
  const cli=spawnSync(process.execPath,['bin/compose.js','work-control','submit','--root',root],
    {env:{HOME:parent,PATH:process.env.PATH},encoding:'utf8',input:JSON.stringify(body)})
  assert.equal(cli.status,0,cli.stderr)
  const restarted=await session(t,parent,root)
  assert.deepEqual((await restarted.call('work_submit',body)).receipt,JSON.parse(cli.stdout).receipt)
  const status=await restarted.call('work_status',{work:'W1'})
  assert.equal(status.version,2)
  assert.deepEqual(status.relationships.links[0].value,edge)
})

test('filed launch status uses one receipt across CLI and MCP without an offer or a new submission', { timeout:75_000 }, async t => {
  const parent=realpathSync(mkdtempSync(join(tmpdir(),'test_work_start_')));
  t.after(()=>rmSync(parent,{recursive:true,force:true}));
  const a=workspace(parent,'test-owner');
  const { claimStart, finishStart } = await import('../lib/roadmap-launch-receipts.js');
  const request='test-launch-123';
  const query={launchRequest:request};
  claimStart(a.root,{workspace:'test-owner',feature:'app:A',unit:'TEST-1',request,digest:'private'});
  const {call}=await session(t,parent,a.root);
  assert.equal((await call('work_status',query)).state,'pending');
  finishStart(a.root,request,{state:'refused',reason:'No available slot',code:1});
  const answer=await call('work_status',query);
  assert.equal(answer.state,'refused');
  assert.equal(answer.receipt.reason,'No available slot');
  assert.ok(!JSON.stringify(answer).includes('private'));
  await call('work_status',{ ...query, work:'W' },true);
  const cli=spawnSync(process.execPath,['bin/compose.js','work-control','status','--root',a.root],
    {env:{HOME:parent,PATH:process.env.PATH},encoding:'utf8',input:JSON.stringify(query)});
  assert.equal(cli.status,0,cli.stderr);
  assert.deepEqual(JSON.parse(cli.stdout),answer);
  assert.equal(existsSync(a.journal),false);
});

test('a verified workflow can be inspected by its exact original request across CLI and MCP', { timeout:75_000 }, async t => {
  const { reviewedProject, localHost } = await import('./helpers/reviewed-start.js');
  const { reviewedPreview, startReviewed } = await import('../lib/reviewed-start.js');
  const { hash } = await import('../lib/roadmap-journal.js');
  const p = await reviewedProject(t);
  const { root, subject, entry, summary } = p;
  const parent = resolve(root, '..');
  mkdirSync(join(parent, '.git'));
  const authority = join(parent, '.compose', 'roadmap-authorities');
  mkdirSync(authority, { recursive:true });
  writeFileSync(join(authority, hash(root) + '.json'), JSON.stringify(p.authority), { mode:0o600 });
  const host = localHost(p);
  const result = await startReviewed(root, reviewedPreview(root, { subject, entry, summary }, host), host);
  assert.equal(result.state, 'accepted');
  const query = { launchRequest:summary.request };
  const { call } = await session(t, parent, root);
  const status = await call('work_status', query);
  assert.equal(status.receipt.origin.workflowRevision, p.workflowRevision);
  assert.equal(status.receipt.origin.run, 'real-test-run');
  const cli = spawnSync(process.execPath, ['bin/compose.js', 'work-control', 'status', '--root', root],
    { env:{ HOME:parent, PATH:process.env.PATH }, encoding:'utf8', input:JSON.stringify(query), timeout:30000 });
  assert.equal(cli.status, 0, cli.stderr);
  assert.deepEqual(JSON.parse(cli.stdout), status);
  assert.equal(p.starts().length, 1);
});
