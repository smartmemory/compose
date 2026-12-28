/**
 * completion-writer-mcp.test.js — end-to-end tests for COMP-MCP-COMPLETION.
 * Spawns the MCP server, speaks JSON-RPC over stdio.
 */
import './helpers/own-port.js';
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

import { writeFeature } from '../lib/feature-json.js';

const ROOT       = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MCP_SERVER = join(ROOT, 'server', 'compose-mcp.js');

const FULL_SHA_A = 'a'.repeat(40);
const FULL_SHA_B = 'b'.repeat(40);

class McpClient {
  constructor(cwd) {
    this.proc = spawn('node', [MCP_SERVER], {
      // COMP-DOGFOOD-EVIDENCE-GATE-1: receipts go to a store inside the temp workspace, never ~/.compose.
      env: { ...process.env, COMPOSE_TARGET: cwd, COMPOSE_EVIDENCE_STORE: join(cwd, '.evidence.jsonl') },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.buf = '';
    this.pending = new Map();
    this.nextId = 1;
    this.proc.stdout.on('data', (chunk) => {
      this.buf += chunk.toString('utf-8');
      let nl;
      while ((nl = this.buf.indexOf('\n')) !== -1) {
        const line = this.buf.slice(0, nl);
        this.buf = this.buf.slice(nl + 1);
        if (!line.trim()) continue;
        try {
          const msg = JSON.parse(line);
          if (msg.id != null && this.pending.has(msg.id)) {
            const { resolve: rs, reject: rj } = this.pending.get(msg.id);
            this.pending.delete(msg.id);
            if (msg.error) rj(new Error(msg.error.message || JSON.stringify(msg.error)));
            else rs(msg.result);
          }
        } catch { /* ignore */ }
      }
    });
  }

  request(method, params) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`MCP request "${method}" timed out`));
        }
      }, 10000);
    });
  }

  callTool(name, args) {
    return this.request('tools/call', { name, arguments: args });
  }

  close() {
    this.proc.kill();
  }
}

// COMP-DOGFOOD-EVIDENCE-GATE-1: record_completion refuses a call with no receipt
// (EVIDENCE_REQUIRED). A `command` receipt (a kind COMPLETE accepts, contracts/evidence-words.json)
// the server re-checks: a fresh log in the temp workspace holding the claimed output line.
function receipt(cwd) {
  const p = join(cwd, 'receipt.log');
  writeFileSync(p, 'tests 1/1 pass\n');
  return { kind: 'command', command: 'node --test', log: p, output_line: 'tests 1/1 pass', at: new Date().toISOString(), by: 'test' };
}

function freshCwd() {
  const cwd = mkdtempSync(join(tmpdir(), 'mcp-completion-'));
  mkdirSync(join(cwd, 'docs', 'features'), { recursive: true });
  return cwd;
}

function seedFeature(cwd, feature) {
  writeFeature(cwd, {
    created: '2026-05-02',
    updated: '2026-05-02',
    phase: 'Phase 1',
    position: 1,
    description: 'test feature',
    ...feature,
  });
}

function parseToolText(result) {
  const text = result.content?.[0]?.text;
  if (!text) throw new Error(`tool returned no text content: ${JSON.stringify(result)}`);
  if (result.isError) return { _isError: true, text };
  return JSON.parse(text);
}

function sabotageRoadmap(cwd) {
  mkdirSync(join(cwd, 'ROADMAP.md'), { recursive: true });
}

describe('compose-mcp completion writer (end-to-end)', () => {
  test('#17 record_completion happy path — return shape correct', async () => {
    const cwd = freshCwd();
    seedFeature(cwd, { code: 'COMP-1', status: 'PLANNED' });
    const client = new McpClient(cwd);
    try {
      const result = await client.callTool('record_completion', {
        evidence: receipt(cwd),
        feature_code: 'COMP-1',
        commit_sha: FULL_SHA_A,
        tests_pass: true,
        files_changed: ['lib/foo.js'],
        notes: 'clean ship',
        set_status: false,
      });
      assert.ok(!result.isError, `unexpected error: ${result.content?.[0]?.text}`);
      const parsed = parseToolText(result);
      assert.equal(parsed.feature_code, 'COMP-1');
      assert.equal(parsed.completion_id, `COMP-1:${FULL_SHA_A}`);
      assert.equal(parsed.commit_sha, FULL_SHA_A);
      assert.equal(parsed.commit_sha_short, FULL_SHA_A.slice(0, 8));
      assert.equal(parsed.status_flip_partial, false);
      assert.equal(parsed.idempotent, false);
      assert.ok(typeof parsed.recorded_at === 'string');
    } finally {
      client.close();
    }
  });

  test('#18 idempotent replay → idempotent: true', async () => {
    const cwd = freshCwd();
    seedFeature(cwd, { code: 'COMP-1', status: 'PLANNED' });
    const client = new McpClient(cwd);
    try {
      const args = {
        evidence: receipt(cwd),
        feature_code: 'COMP-1',
        commit_sha: FULL_SHA_A,
        tests_pass: true,
        files_changed: [],
        set_status: false,
      };
      await client.callTool('record_completion', args);
      const result2 = await client.callTool('record_completion', args);
      assert.ok(!result2.isError, `unexpected error: ${result2.content?.[0]?.text}`);
      const parsed2 = parseToolText(result2);
      assert.equal(parsed2.idempotent, true);
    } finally {
      client.close();
    }
  });

  test('#19 FEATURE_NOT_FOUND: response error contains [FEATURE_NOT_FOUND]', async () => {
    const cwd = freshCwd();
    const client = new McpClient(cwd);
    try {
      const result = await client.callTool('record_completion', {
        evidence: receipt(cwd),
        feature_code: 'MISSING-1',
        commit_sha: FULL_SHA_A,
        tests_pass: true,
        files_changed: [],
        set_status: false,
      });
      assert.ok(result.isError, 'result should be an error');
      const text = result.content?.[0]?.text || '';
      assert.match(text, /\[FEATURE_NOT_FOUND\]/);
    } finally {
      client.close();
    }
  });

  // COMP-COMPLETION-GATE changed this contract deliberately, and for the better.
  // This used to assert that completing a KILLED feature wrote the completion
  // record and THEN failed the status flip — leaving an orphan completion record
  // attached to a killed feature. The gate's preflight now refuses a terminal
  // status before anything is written, so there is no orphan to clean up.
  //
  // The STATUS_FLIP_AFTER_COMPLETION_RECORDED path is still real and still
  // covered by #20b below (ROADMAP partial write), so no coverage is lost here.
  test('#20 a KILLED feature is refused at preflight, and NO record is written', async () => {
    const cwd = freshCwd();
    seedFeature(cwd, { code: 'COMP-1', status: 'KILLED' });
    const client = new McpClient(cwd);
    try {
      const result = await client.callTool('record_completion', {
        evidence: receipt(cwd),
        feature_code: 'COMP-1',
        commit_sha: FULL_SHA_A,
        tests_pass: true,
        files_changed: [],
        set_status: true,
      });
      assert.ok(result.isError, 'result should be an error');
      const text = result.content?.[0]?.text || '';
      assert.match(text, /KILLED/, `expected the terminal status named in: ${text}`);

      const feature = JSON.parse(
        readFileSync(join(cwd, 'docs', 'features', 'COMP-1', 'feature.json'), 'utf8'),
      );
      assert.equal(feature.status, 'KILLED', 'status must be untouched');
      assert.equal(
        (feature.completions || []).length, 0,
        'a refused completion must not leave a completion record behind',
      );
    } finally {
      client.close();
    }
  });

  test('#20b ROADMAP regen failure after the flip is reported as partial, not an error', async () => {
    // Slice 3 (AC-4c): projections (ROADMAP, vision, events) never fail a
    // completion; they are re-drivable and reported. status_flip_partial is
    // the writer-shaped view of the gate's {partial:true, failures:[…]}.
    const cwd = freshCwd();
    seedFeature(cwd, { code: 'COMP-1', status: 'PLANNED' });
    sabotageRoadmap(cwd);
    const client = new McpClient(cwd);
    try {
      const result = await client.callTool('record_completion', {
        evidence: receipt(cwd),
        feature_code: 'COMP-1',
        commit_sha: FULL_SHA_A,
        tests_pass: true,
        files_changed: [],
        set_status: true,
      });
      assert.ok(!result.isError, `should succeed with partial: ${result.content?.[0]?.text}`);
      const body = JSON.parse(result.content[0].text);
      assert.equal(body.status_flip_partial, true);
      assert.deepEqual(body.status_changed, { from: 'PLANNED', to: 'COMPLETE' });
    } finally {
      client.close();
    }
  });

  test('#21 get_completions filter round-trip — reads back the just-written record', async () => {
    const cwd = freshCwd();
    seedFeature(cwd, { code: 'COMP-1', status: 'PLANNED' });
    const client = new McpClient(cwd);
    try {
      // Write
      await client.callTool('record_completion', {
        evidence: receipt(cwd),
        feature_code: 'COMP-1',
        commit_sha: FULL_SHA_A,
        tests_pass: true,
        files_changed: ['lib/foo.js'],
        notes: 'test notes',
        set_status: false,
      });

      // Read back
      const getResult = await client.callTool('get_completions', {
        feature_code: 'COMP-1',
      });
      assert.ok(!getResult.isError, `unexpected error: ${getResult.content?.[0]?.text}`);
      const parsed = parseToolText(getResult);
      assert.equal(parsed.count, 1);
      const rec = parsed.completions[0];
      // All documented fields present
      assert.ok('feature_code' in rec, 'feature_code');
      assert.ok('completion_id' in rec, 'completion_id');
      assert.ok('commit_sha' in rec, 'commit_sha');
      assert.ok('commit_sha_short' in rec, 'commit_sha_short');
      assert.ok('tests_pass' in rec, 'tests_pass');
      assert.ok('files_changed' in rec, 'files_changed');
      assert.ok('recorded_at' in rec, 'recorded_at');
      assert.ok('recorded_by' in rec, 'recorded_by');
      assert.equal(rec.notes, 'test notes');
      assert.equal(rec.feature_code, 'COMP-1');
      assert.equal(rec.commit_sha, FULL_SHA_A);
    } finally {
      client.close();
    }
  });
});
