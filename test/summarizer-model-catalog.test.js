import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { tier } from './helpers/model-catalog.js';

test('summarizer reads the catalog fast tier and preserves env/explicit overrides', t => {
  const dir = mkdtempSync(join(tmpdir(), 'compose-summarizer-model-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'claude'), `#!${process.execPath}
    const fs=require('node:fs');fs.writeFileSync('argv.json',JSON.stringify(process.argv.slice(2)));
    console.log(JSON.stringify({summary:'controlled output'}));`, { mode: 0o755 });
  for (const [override, explicit, expected] of [
    ['', null, tier('claude', 'fast').model],
    ['fixture-env', null, 'fixture-env'],
    ['fixture-env', 'fixture-explicit', 'fixture-explicit'],
  ]) {
    const output = execFileSync(process.execPath, ['--input-type=module', '-e', `
      import {summarize} from './server/summarizer.js';
      console.log(JSON.stringify(await summarize('test', {projectRoot:${JSON.stringify(dir)},
        ${explicit ? `model:${JSON.stringify(explicit)}` : ''}})));`], {
      cwd: new URL('..', import.meta.url), encoding: 'utf8',
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, SUMMARIZER_MODEL: override },
    });
    assert.deepEqual(JSON.parse(output), { summary: 'controlled output' });
    const argv = JSON.parse(readFileSync(join(dir, 'argv.json')));
    assert.equal(argv[argv.indexOf('--model') + 1], expected);
  }
});

test('COMP-EFFORT-SUMMARIES-1: outputFormat json returns the model JSON with the CLI usage; a missing CLI says missing', t => {
  const dir = mkdtempSync(join(tmpdir(), 'compose-summarizer-json-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'claude'), `#!${process.execPath}
    const fs=require('node:fs');fs.writeFileSync('argv.json',JSON.stringify(process.argv.slice(2)));
    console.log(JSON.stringify({type:'result',is_error:false,result:'{"efforts":[]}',duration_ms:12,total_cost_usd:0.001,usage:{input_tokens:7,output_tokens:3}}));`, { mode: 0o755 });
  const run = (bin) => JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', `
      import {summarize} from './server/summarizer.js';
      console.log(JSON.stringify(await summarize('test', {projectRoot:${JSON.stringify(dir)}, outputFormat:'json', bin:${JSON.stringify(bin)}})));`], {
    cwd: new URL('..', import.meta.url), encoding: 'utf8', env: { ...process.env, PATH: `${dir}:${process.env.PATH}` },
  }));
  const ok = run('claude');
  assert.deepEqual(ok, { ok: true, data: { efforts: [] }, usage: { input_tokens: 7, output_tokens: 3 }, durationMs: 12, costUsd: 0.001, why: null });
  const argv = JSON.parse(readFileSync(join(dir, 'argv.json')));
  assert.equal(argv[argv.indexOf('--output-format') + 1], 'json');
  assert.equal(argv[argv.indexOf('--tools') + 1], '', 'lean spawn: no tools');
  assert.ok(argv.includes('--strict-mcp-config') && argv.includes('--no-session-persistence'));
  assert.equal(run(join(dir, 'no-such-claude')).why, 'missing');
});
