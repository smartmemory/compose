import './helpers/own-port.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import express from 'express';

import { appendGsdEvent, gsdEventsPath } from '../lib/gsd-events.js';
import { jevGateDefault } from '../lib/gate-jev.js';
import { VisionWriter } from '../lib/vision-writer.js';
import { attachBuildRoutes } from '../server/build-routes.js';

// A made-up word: wherever a failure text goes, what stands behind "password=" stays here.
const WORD = 'zebra-Quartz-77';
const TEXT = `Login failed with password=${WORD} and nothing else`;
const HIDDEN = 'Login failed with password=*** and nothing else';

const folder = t => {
  const dir = mkdtempSync(join(tmpdir(), 'failure-text-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test('an approval does not show it', async t => {
  const dir = folder(t);
  const id = await new VisionWriter(dir, { port: 19990 }).createGate('flow-1', 'ship_gate', 'item-1', { summary: TEXT });
  const { gates } = JSON.parse(readFileSync(join(dir, 'vision-state.json'), 'utf8'));
  assert.equal(gates.find(gate => gate.id === id).summary, HIDDEN);
});

test('the event log of a GSD run does not show it', t => {
  const dir = folder(t);
  appendGsdEvent(dir, 'GSD-1', 'failed', { reason: TEXT });
  assert.equal(JSON.parse(readFileSync(gsdEventsPath(dir, 'GSD-1'), 'utf8')).reason, HIDDEN);
});

test('the summary that a gate sends out for a suggestion does not carry it', async () => {
  let sent = null;
  await jevGateDefault(TEXT, {
    env: { COMPOSE_GATE_JEV: '1', JEV_API_KEY: 'made-up' }, warn: () => {},
    transport: async body => { sent = JSON.stringify(body); return { answers: { gate: { choice: 'APPROVE' } } }; },
  });
  assert.ok(sent?.includes('password=***'), String(sent));
  assert.ok(!sent.includes(WORD));
});

test('the answers of the server and the receipt of a start do not show it', async t => {
  const root = folder(t);
  process.env.COMPOSE_API_TOKEN = 'made-up-token';
  const app = express();
  app.use(express.json());
  const outcomes = [async () => { throw new Error(TEXT); }, async () => ({ status: 'failed', failureReason: TEXT })];
  attachBuildRoutes(app, {
    runBuild: () => outcomes.shift()(), abortBuild: async () => ({ ok: false, reason: TEXT }),
    getDataDir: () => join(root, '.compose/data'), getTargetRoot: () => root,
  });
  const server = await new Promise(done => { const s = app.listen(0, '127.0.0.1', () => done(s)); });
  t.after(() => new Promise(done => server.close(done)));
  const post = async (path, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method: 'POST',
      headers: { 'content-type': 'application/json', 'x-compose-token': 'made-up-token' }, body: JSON.stringify(body) });
    return res.json();
  };
  assert.equal((await post('/api/build/start', { featureCode: 'F-1' })).error, HIDDEN);
  assert.equal((await post('/api/build/start', { featureCode: 'F-1' })).failureReason, HIDDEN);
  assert.equal((await post('/api/build/abort', { featureCode: 'F-1' })).error, HIDDEN);
  const stored = readdirSync(root, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile())
    .map(entry => readFileSync(join(entry.parentPath, entry.name), 'utf8')).join('\n');
  assert.ok(stored.includes('password=***'), 'the receipt keeps the reason');
  assert.ok(!stored.includes(WORD));
});
