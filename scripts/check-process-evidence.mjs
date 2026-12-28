// Reconcile the live local Process reading without saving unit IDs or queue data.
// Usage: node scripts/check-process-evidence.mjs [port] [lane|*] [from through]
import assert from 'node:assert/strict';
import { BUCKETS, RULES } from '../lib/process-metrics.js';
import { ownKeyHeaders, signInRefusal } from '../lib/own-server.js';

const [, , port = '4001', choice, from, through] = process.argv;
if (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535 || process.argv.length > 4 && process.argv.length !== 6)
  throw Error('Expected a local port, optional lane and optional UTC date pair');
const selected = choice === '*' ? null : choice;
const range = from !== undefined ? {from, through} : {};
const url = 'http://127.0.0.1:' + port + '/api/process';

async function read(params) {
  const path = params ? '/evidence?' + new URLSearchParams(params) : '';
  const response = await fetch(url + path, { redirect: 'error', headers: ownKeyHeaders(url), signal: AbortSignal.timeout(15000) });
  if (response.status === 401) throw Error(signInRefusal());
  if (response.status === 409) throw Error('Reading changed. Recheck this lane with a fresh revision.');
  if (!response.ok) throw Error('Process read failed with HTTP ' + response.status);
  return response.json();
}

async function reconcile(lane, reading) {
  const { revision } = reading;
  let { timeSplit, value } = reading;
  let window;
  if (reading.error || !revision || !timeSplit) throw Error('Lane evidence unavailable');
  const counts = { known: 0, unknown: 0, outside: 0 };
  const rules = Object.fromEntries(RULES.map(k => [k, 0]));
  const minutes = Object.fromEntries(BUCKETS.map(k => [k, 0]));
  const reversed = {};
  let seen = 0;
  let page = 0;
  let stale = false;
  do {
    const result = await read({ lane, revision, page: ++page, ...range });
    assert.equal(result.lane, lane);
    assert.equal(result.revision, revision);
    assert.equal(result.page, page);
    if (from !== undefined) {
      assert.equal(result.window.from, from);
      assert.equal(result.window.through, through);
      window ??= result.window;
      assert.deepEqual(result.window, window);
      timeSplit = window.timeSplit;
      value = {rows:window.count};
      assert.ok(window.count + window.undated <= reading.value.rows);
    }
    assert.equal(result.total, value.rows);
    assert.ok(Number.isInteger(result.size) && result.size > 0);
    assert.equal(result.rows.length, Math.min(result.size, result.total - seen));
    stale ||= result.stale;
    for (const row of result.rows) {
      seen++;
      if (window) {
        assert.ok(Number.isFinite(row.landed));
        const date = new Date(row.landed).toISOString().slice(0, 10);
        assert.ok(date >= from && date <= through);
      }
      assert.ok(Object.hasOwn(counts, row.status));
      counts[row.status]++;
      if (row.status === 'known') {
        assert.ok(!row.issue);
        for (const bucket of BUCKETS) {
          assert.ok(Number.isFinite(row.minutes[bucket]) && row.minutes[bucket] >= 0);
          minutes[bucket] += row.minutes[bucket];
        }
      } else {
        assert.ok(!row.minutes && row.issue?.stage && row.issue.reason);
        if (row.status === 'unknown') {
          assert.ok(RULES.includes(row.rule));
          rules[row.rule]++;
        }
        if (row.issue.reason === 'reversed') {
          const { stage, start, end } = row.issue;
          assert.ok(Number.isFinite(start) && Number.isFinite(end) && end < start);
          reversed[stage] = (reversed[stage] ?? 0) + 1;
        }
      }
    }
  } while (seen < value.rows);
  for (const [status, n] of Object.entries(counts)) assert.equal(n, timeSplit[status]);
  assert.deepEqual(rules, timeSplit.byRule);
  assert.deepEqual(minutes, timeSplit.minutes);
  return { lane, revision, ...range, undated:window?.undated, pages: page, ...counts, reversed, stale, warnings: reading.warnings.length };
}

const { stamps } = (await read()).sources;
const lanes = stamps.value?.lanes;
if (!lanes || !Object.keys(lanes).length || (selected && !Object.hasOwn(lanes, selected)))
  throw Error('No matching lane readings');
for (const [lane, reading] of Object.entries(lanes)) {
  if (selected && lane !== selected) continue;
  try {
    const record = await reconcile(lane, reading);
    console.log(JSON.stringify({ ...record, stale: stamps.stale || record.stale }));
  } catch (error) {
    console.error(JSON.stringify({ lane, error: error.message }));
    process.exitCode = 1;
  }
}
