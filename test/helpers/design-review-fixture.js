// Real records for the browser-like tests, written and read by design-review-records.mjs in its own process.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolve } from 'node:path';

const run = promisify(execFile);

export async function designReviewRecords(items, options = {}) {
  const script = resolve(process.cwd(), 'test/helpers/design-review-records.mjs');
  const { stdout } = await run(process.execPath, [script, JSON.stringify([items, options])], { timeout: 30000 });
  return JSON.parse(stdout.slice(stdout.indexOf('{"')));
}
