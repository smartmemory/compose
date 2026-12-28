import { getModelCatalog } from '../lib/model-catalog.js';
/**
 * summarizer.js — Spawn a Claude CLI subprocess to summarize batch events as JSON.
 *
 * Model-agnostic: defaults to the catalog's Claude fast tier but accepts any model.
 * Extracted from SessionManager for independent reuse and testing.
 */

import { cleanSpawnEnv } from './spawn-env.js';
import { spawn } from 'node:child_process';
import path from 'node:path';

import { getTargetRoot } from './project-root.js';


const defaultModel = () => process.env.SUMMARIZER_MODEL || getModelCatalog().catalog.tiers.claude.fast.model;

// ---------------------------------------------------------------------------
// Prompt builder
// ---------------------------------------------------------------------------

/**
 * Format batch events into a prompt asking the model for structured JSON.
 *
 * @param {Array} batch — array of buffered tool-use events
 * @param {string} [projectRoot]
 * @returns {string}
 */
export function buildSummaryPrompt(batch, projectRoot = getTargetRoot()) {
  const eventLines = batch.map(evt => {
    const itemLabel = evt.itemTitles.length > 0
      ? ` [${evt.itemTitles.join(', ')}]`
      : '';
    const fileLabel = evt.filePath
      ? ` on ${path.relative(projectRoot, evt.filePath) || evt.filePath}`
      : ' on (no file)';
    return `- ${evt.tool}${fileLabel}${itemLabel}: ${evt.input}`;
  }).join('\n');

  return `Summarize these developer tool actions as a JSON object. Return ONLY valid JSON, no markdown.

Events:
${eventLines}

JSON schema:
{
  "summary": "one sentence describing what these actions accomplish together",
  "intent": "feature|bugfix|refactor|test|docs|config|debug",
  "component": "which part of the system (derived from file paths)",
  "complexity": "trivial|low|medium|high",
  "signals": ["string tags like new_file, error_handling, api_change, test_added"],
  "status_hint": "review_ready|needs_test|blocked|null"
}`;
}

// ---------------------------------------------------------------------------
// Summarize caller
// ---------------------------------------------------------------------------

/**
 * Spawn `claude -p <prompt> --model <model> --max-turns 1` with CLAUDECODE unset.
 * Parse JSON from output. Returns parsed object or null on failure.
 *
 * @param {string} prompt
 * @param {object} [opts]
 * @param {string} [opts.model]       — model to use (default: catalog Claude fast tier or SUMMARIZER_MODEL env)
 * @param {string} [opts.projectRoot]
 * @param {'json'} [opts.outputFormat] — COMP-EFFORT-SUMMARIES-1: pass `--output-format json` and resolve
 *   `{ok, data, usage, durationMs, costUsd, why}` (usage = the CLI's own token counts) instead of the bare object;
 *   `why` is 'missing' when the binary is not found. Without it the behaviour is unchanged.
 * @param {string} [opts.bin] — the CLI to spawn (default `claude` on PATH)
 * @returns {Promise<object|null>}
 */
export function summarize(prompt, { model = defaultModel(), projectRoot = getTargetRoot(), outputFormat = null, bin = 'claude' } = {}) {
  if (outputFormat === 'json') return summarizeJson(prompt, { model, projectRoot, bin });
  return new Promise((resolve) => {
    const cleanEnv = cleanSpawnEnv({ COMPOSE_TARGET: projectRoot, NO_COLOR: '1' });

    const proc = spawn(bin, [
      '-p', prompt,
      '--model', model,
      '--max-turns', '1',
    ], {
      cwd: projectRoot,
      env: cleanEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';

    proc.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
    proc.stderr.on('data', (chunk) => { stderr += chunk.toString(); });

    proc.on('error', (err) => {
      console.error('[session] Summarizer spawn error:', err.message);
      resolve(null);
    });

    proc.on('close', (code) => {
      if (code !== 0) {
        console.error(`[session] Summarizer exited with code ${code}:`, stderr.slice(0, 200));
        resolve(null);
        return;
      }

      try {
        const json = extractJSON(stdout);
        resolve(json);
      } catch (err) {
        console.error('[session] Summarizer JSON parse failed:', err.message, 'raw:', stdout.slice(0, 300));
        resolve(null);
      }
    });
  });
}

// A one-shot text task needs no tools, MCP servers, skills, settings hooks or saved session. Measured 2026-12-14 on
// this seat (units/COMP-EFFORT-SUMMARIES-1/report.md): a 20-character prompt cost 92,643 cache-create + 14,749
// cache-read tokens with the default spawn and 3,402 + 0 with these flags. Not --bare: it skips the keychain sign-in.
export const LEAN_ARGS = Object.freeze(['--system-prompt', 'You turn numbered source lines into short plain-English JSON status lines.',
  '--tools', '', '--strict-mcp-config', '--disable-slash-commands', '--setting-sources', '', '--no-session-persistence']);

function summarizeJson(prompt, { model, projectRoot, bin }) {
  const started = Date.now();
  return new Promise((resolve) => {
    let proc;
    const fail = (why) => resolve({ ok: false, data: null, usage: null, durationMs: Date.now() - started, costUsd: null, why });
    try {
      proc = spawn(bin, ['-p', prompt, '--model', model, '--max-turns', '1', '--output-format', 'json', ...LEAN_ARGS], {
        cwd: projectRoot, env: cleanSpawnEnv({ COMPOSE_TARGET: projectRoot, NO_COLOR: '1' }), stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) { fail(err.code === 'ENOENT' ? 'missing' : 'spawn failed: ' + err.message); return; }
    let stdout = ''; let stderr = '';
    proc.stdout.on('data', (c) => { stdout += c.toString(); });
    proc.stderr.on('data', (c) => { stderr += c.toString(); });
    proc.on('error', (err) => fail(err.code === 'ENOENT' ? 'missing' : 'spawn error: ' + err.message));
    proc.on('close', (code) => {
      if (code !== 0) { fail('exit ' + code + ': ' + stderr.slice(0, 200)); return; }
      let env;
      try { env = JSON.parse(stdout.trim()); } catch (err) { fail('CLI envelope not JSON: ' + err.message); return; }
      const base = { usage: env.usage ?? null, durationMs: env.duration_ms ?? (Date.now() - started), costUsd: env.total_cost_usd ?? null };
      if (env.is_error) { resolve({ ok: false, data: null, ...base, why: 'CLI error: ' + String(env.result ?? env.subtype).slice(0, 200) }); return; }
      try { resolve({ ok: true, data: extractJSON(String(env.result ?? '')), ...base, why: null }); }
      catch (err) { resolve({ ok: false, data: null, ...base, why: 'model output not JSON: ' + err.message }); }
    });
  });
}

// ---------------------------------------------------------------------------
// JSON extractor
// ---------------------------------------------------------------------------

/**
 * Extract JSON from model output, handling possible markdown fences.
 *
 * @param {string} text — raw stdout
 * @returns {object}
 * @throws {Error} if no JSON found
 */
export function extractJSON(text) {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const fenceMatch = trimmed.match(/```(?:json)?\s*\n?([\s\S]*?)\n?\s*```/);
    if (fenceMatch) {
      return JSON.parse(fenceMatch[1].trim());
    }
    const braceMatch = trimmed.match(/\{[\s\S]*\}/);
    if (braceMatch) {
      return JSON.parse(braceMatch[0]);
    }
    throw new Error('No JSON found in output');
  }
}
