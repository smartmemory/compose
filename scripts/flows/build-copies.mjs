#!/usr/bin/env node
/**
 * build-copies.mjs: a person sees and steers the private copies of builds, in a real browser.
 *
 *   node scripts/flows/build-copies.mjs [folder for the pictures]
 *
 * Made-up project, real Git, this checkout's server and cockpit (flow-env.mjs), no agent and no model. The copies are made with the
 * functions the build itself uses, and the retries that commands hold ask the real engine. While the server has no route for integrate and discard, the browser's request is answered here by
 * the same merge (lib/build-work/deliver.js) after the contract's checks, and the last line says so.
 */
import '../../test/helpers/git-env-scrub.js';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';
import { REPO, makeSandbox, startCockpit, startServer, stopAll } from './flow-env.mjs';

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main(process.argv[2] ?? null);

async function main(pictures) {
const sb = makeSandbox('build-copies');
let server = null;
let cockpit = null;
let browser = null;
process.on('exit', () => { stopAll(server?.child, cockpit?.child); sb.remove(); });
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(130));

let failed = 0;
const check = (what, ok, seen = '') => { if (!ok) failed += 1; console.log((ok ? 'PASS ' : 'FAIL ') + what + (ok || !seen ? '' : ': ' + String(seen).slice(0, 600))); };

// 1. The project
const { git, put } = await import('../../test/helpers/build-work.js');
const ws = sb.ws;
cpSync(join(REPO, 'pipelines'), join(ws, 'pipelines'), { recursive: true });
git(ws, 'init', '-qb', 'main');
git(ws, 'config', 'user.name', 'Flow');
git(ws, 'config', 'user.email', 'flow@example.invalid');
put(ws, '.gitignore', '.compose/data/\n.env.local\n');
put(ws, 'src/desk.js', 'export const desk = 1;\n');
put(ws, 'notes.md', 'Notes\n');
git(ws, 'add', '-A');
git(ws, 'commit', '-qm', 'Open the shop');

// Made up for this run: the sandbox server refuses to merge or delete for a page that does not send it.
process.env.COMPOSE_API_TOKEN = process.env.VITE_COMPOSE_API_TOKEN = randomUUID();
server = await startServer(sb);
cockpit = await startCockpit(sb, server);
// From here on the copies of this program lie in the sandbox HOME, where the server looks for them.
process.env.PLAYWRIGHT_BROWSERS_PATH ??= join(process.env.HOME, 'Library/Caches/ms-playwright');
process.env.HOME = sb.home;
const { reserveWork, activateWork, checkpoint, readWork, listWork } = await import('../../lib/build-work/record.js');
const { sealWork } = await import('../../lib/build-work/seal.js');
const { deliverWork } = await import('../../lib/build-work/deliver.js');
const { cleanupWork } = await import('../../lib/build-work/recovery.js');
const { prepareInputs } = await import('../../lib/build-work/setup.js');
const { StratumMcpClient } = await import('../../lib/stratum-mcp-client.js');
const { resolveStratumMcpConnection } = await import('../../lib/stratum-engine.js');
const { openLocalPath } = await import('../../server/open-path.js');
const { claimBuildStart } = await import('../../lib/build-start-claim.js');

// 2. The copies
const LONG = 'SHOP-CHECKOUT-WITH-A-VERY-LONG-NAME-THAT-NOBODY-SHORTENED-BEFORE-FILING-IT-12';
const past = [];
let minute = 0;
function copyOf(code, files, { seal = true, status = 'complete', reason, phase = 'retained', ready = seal, more = {}, flowId, hook } = {}) {
  const work = reserveWork({ project: ws, target: ws, code, mode: 'feature' });
  mkdirSync(work.root);
  git(work.root, 'init', '-qb', work.branch);
  git(work.root, 'config', 'user.name', 'Flow');
  git(work.root, 'config', 'user.email', 'flow@example.invalid');
  git(work.root, 'fetch', '-q', ws, work.base);
  git(work.root, 'checkout', '-qB', work.branch, work.base);
  activateWork(work);
  flowId ??= 'flow-' + work.id;
  checkpoint(work, 'running', { flowId, status: 'running' });
  for (const [name, text] of Object.entries(files)) put(work.root, name, text);
  if (hook) { put(work.root, '.git/hooks/pre-commit', hook); chmodSync(join(work.root, '.git/hooks/pre-commit'), 0o755); }
  if (seal) sealWork(work);
  if (phase !== 'running') checkpoint(work, phase, { status, reason, ...(ready && { ready: { at: new Date().toISOString(), ...(typeof ready === 'object' && ready) } }), ...more });
  if (phase !== 'running') {
    const at = new Date(Date.now() - 3600_000 + (minute += 1) * 60_000);
    past.push({ featureCode: code, flowId, mode: 'feature', workflow: 'build', status, startedAt: new Date(at - 600_000).toISOString(),
      completedAt: at.toISOString(), durationMs: 600_000, cost_usd: null, stepCount: 4, steps: [], ...(status === 'failed' && { failureReason: reason }) });
  }
  return work;
}
const mergedOne = copyOf('SHOP-1', { 'src/door.js': 'export const door = 1;\n' });
await deliverWork(mergedOne);
await cleanupWork(mergedOne);
copyOf('SHOP-2', { 'src/till.js': 'export const till = 1;\n', 'src/desk.js': 'export const desk = 2;\n' }, { reason: 'Keep your drafts in src/desk.js. Commit or move them and retry delivery.' });
copyOf(LONG, { ['src/' + 'a-folder-with-a-long-name/'.repeat(4) + 'file.js']: '1\n', 'src/half.js': '2\n' }, { seal: false, status: 'failed', reason: 'The review found a problem that the agent did not solve.' });
const clash = copyOf('SHOP-4', { 'src/desk.js': 'export const desk = 4;\n' }, { reason: 'Your project and this build changed the same places.' });
checkpoint(clash, 'retained', { conflict: { ours: clash.seal.commit, theirs: git(ws, 'rev-parse', 'HEAD'), files: ['src/desk.js'] } });
const lost = copyOf('SHOP-5', { 'src/lost.js': '1\n' }, { reason: 'The checks failed.' });
renameSync(lost.root, lost.root + '-moved');
copyOf('SHOP-6', { 'src/six.js': '1\n' }, { seal: false, phase: 'running' }); // its program is gone
const release = claimBuildStart(ws, 'SHOP-7', 'feature');
copyOf('SHOP-7', { 'src/seven.js': '1\n' }, { seal: false, phase: 'running' });
copyOf('SHOP-8', { 'src/eight.js': '1\n' }, { reason: 'Your branch has moved since the review.', more: { hold: { kind: 'approval', commit: git(ws, 'rev-parse', 'HEAD'), reason: 'moved' } } });
// Finished builds that the engine itself will hold, each for another reason, once the branch has moved.
const item = await (await fetch(server.base + '/api/vision/items', { method: 'POST', headers: { 'content-type': 'application/json', 'x-compose-token': process.env.COMPOSE_API_TOKEN },
  body: JSON.stringify({ type: 'feature', title: 'Held builds', status: 'in_progress' }) })).json();
const done = { description: 'the work', tracksRecord: true, itemId: item.id }; // no feature record is made here, so each merge leaves its item open
copyOf('HELD-REVIEW', { 'src/review.js': '1\n' }, { reason: 'Your project had changes.', ready: done, more: { reviewed: true } });
copyOf('HELD-CHECKS', { 'src/checks.js': '1\n' }, { reason: 'Your project had changes.', ready: { ...done, preMergeGate: ['grep -q open src/shop-state.txt'] } });
const stratum = new StratumMcpClient();
await stratum.connect(resolveStratumMcpConnection(ws));
const planned = await stratum.plan({ version: 1, contracts: { Note: { text: 'string' } }, flows: { entry: 'main', main: { input: {}, output: { from: '${say.output}', contract: 'Note' }, steps: [{ id: 'say', agent: 'claude', do: 'Say it.', out: 'Note' }] } } }, 'main', {});
await stratum.close();
const COMMANDS = { reason: 'The item remains open because Compose could not confirm that every command ended.', ready: done, more: { hold: { kind: 'commands' } } };
copyOf('HELD-COMMANDS', { 'src/commands.js': '1\n' }, { ...COMMANDS, flowId: planned.runId });
copyOf('HELD-UNKNOWN', { 'src/unknown.js': '1\n' }, COMMANDS);
put(ws, 'docs/plan.md', 'the plan as the build read it\n');
const told = copyOf('HELD-DOCUMENT', { 'src/document.js': '1\n' }, { seal: false, reason: 'Your project had changes.', ready: done });
await prepareInputs(told, { inputs: [join(told.target, 'docs/plan.md')] });
checkpoint(told, 'retained', { featureDir: join(told.cwd, 'docs/features/HELD-DOCUMENT') });
put(ws, 'docs/plan.md', 'the plan was changed since\n');
copyOf('HELD-HOOK', { 'src/hook.js': 'made here\n' }, { reason: 'Your project had changes.', ready: done, hook: '#!/bin/sh\necho formatted > src/hook.js && git add src/hook.js\n' });
writeFileSync(join(ws, '.compose/data/build-work/damaged.json'), '{');
for (let n = 10; n < 22; n++) copyOf('MANY-' + n, { ['src/many-' + n + '.js']: '1\n' }, { seal: false, status: 'aborted', reason: 'Stopped by a person.' });
writeFileSync(join(ws, '.compose/data/build-history.jsonl'), past.map((entry) => JSON.stringify(entry)).join('\n') + '\n');
put(ws, 'src/desk.js', 'export const desk = "my draft";\n');
put(ws, '.env.local', 'NAME_ONLY=1\n');

// 3. The two requests, as long as the server does not know them
let standIn = false;
const posts = [];
async function answer(route) {
  const request = route.request();
  posts.push(request.url());
  const res = await route.fetch();
  if (res.status() !== 404 || (res.headers()['content-type'] ?? '').includes('json')) return route.fulfill({ response: res });
  standIn = true;
  const [, id, action] = /work\/([^/]+)\/(\w+)$/.exec(request.url());
  const body = request.postDataJSON();
  const work = readWork(ws, id);
  const say = (status, said) => route.fulfill({ status, json: said });
  if (work.phase !== body.expected.phase || work.updatedAt !== body.expected.updatedAt) return say(409, { error: 'This build changed since the page showed it. Look again.' });
  try {
    if (action === 'integrate') {
      await deliverWork(work);
      await cleanupWork(work);
      return say(200, { ok: true, work });
    }
    if (body.confirm !== id) return say(400, { error: 'Confirm which build is discarded.' });
    rmSync(dirname(work.root), { recursive: true, force: true });
    checkpoint(work, 'removed', { discarded: { at: new Date().toISOString() } });
    return say(200, { ok: true, work });
  } catch (error) {
    checkpoint(work, 'retained', { reason: error.message });
    return say(409, { error: error.message, work });
  }
}

// 4. The browser
browser = await chromium.launch({ channel: 'chromium-headless-shell' });
const errors = [];
const opened = [];
const shot = async (page, name) => { if (pictures) { mkdirSync(pictures, { recursive: true }); await page.screenshot({ path: join(pictures, name + '.png') }); } };
const all = (page) => page.getByRole('button', { name: /^Show \d+ more$/ }).click();
async function open(size, path, picture) {
  const context = await browser.newContext({ viewport: size, hasTouch: size.width < 500, reducedMotion: 'reduce' });
  await context.route(/^https?:\/\/(127\.0\.0\.1|localhost):(4001|4002)\//, (route) => { errors.push('left the sandbox: ' + route.request().url()); return route.abort(); });
  // The server's own checks, without a window of the file manager on this computer.
  await context.route(/\/api\/fleet\/open-path/, async (route) => route.fulfill({ json: await openLocalPath(route.request().postDataJSON(), { home: sb.home, spawner: (argv) => opened.push(argv.at(-1)) }) }));
  await context.route(/\/api\/build\/work\/[^/]+\/(integrate|discard)$/, answer);
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(cockpit.base + path);
  await page.getByTestId('build-folders').waitFor({ timeout: 60_000 });
  await page.getByTestId('build-folders-total').getByText('on disk').waitFor({ timeout: 30_000 });
  if (picture) await shot(page, picture);
  await all(page);
  return page;
}
const folder = (page, code) => page.getByTestId('build-folder').filter({ has: page.getByRole('heading', { name: code, exact: true }) });
const wide = (page) => page.evaluate(() => {
  const list = document.querySelector('[data-testid=build-folders]');
  const over = [...list.querySelectorAll('*')].filter((el) => el.getBoundingClientRect().right > window.innerWidth + 1).length;
  return { page: document.documentElement.scrollWidth - window.innerWidth, over };
});
const small = (page) => page.evaluate(() => [...document.querySelectorAll('[data-testid=build-folders] button')].filter((el) => el.getBoundingClientRect().height < 44).map((el) => el.textContent));

const DESKTOP = { width: 1280, height: 860 };
const PHONE = { width: 390, height: 844 };
const page = await open(DESKTOP, '/?view=build-history', '01-desktop-list');
const total = page.getByTestId('build-folders-total');
check('every open copy is listed, the unreadable one too', await page.getByTestId('build-folder').count() === listWork(ws).filter((work) => work.phase !== 'removed').length, await page.getByTestId('build-folder').count());
check('the total counts what is not merged and its size', /^\d+ builds are not merged · .+ on disk/.test(await total.innerText()), await total.innerText());
check('a merged and cleaned up build is not among them', await folder(page, 'SHOP-1').count() === 0);
check('desktop: nothing is wider than the page', Object.values(await wide(page)).every((n) => n <= 0), JSON.stringify(await wide(page)));
const past2 = page.locator('div').filter({ hasText: 'SHOP-2' }).filter({ has: page.getByTestId('build-copy') });
check('history: the merged run names its merge and clean-up', await page.getByTestId('build-copy').filter({ hasText: 'Its copy is cleaned up' }).count() === 1);
check('history: a run that ended well but is not merged says so', await past2.count() > 0 && /needs review/i.test(await past2.last().innerText()), await past2.last().innerText().catch(() => ''));
for (const [code, words] of [['SHOP-4', 'Settle src/desk.js in the copy'], ['SHOP-5', 'Folder missing'], ['SHOP-6', 'Interrupted, not merged'], ['SHOP-7', 'Compose is at work here.'], [LONG, 'The run failed.']]) {
  const said = await folder(page, code).innerText();
  check(code.slice(0, 12) + ' says "' + words + '"', said.includes(words), said);
}
check('a build at work has no Retry and no Discard', await folder(page, 'SHOP-7').getByRole('button', { name: /Retry|Discard/ }).count() === 0);
await folder(page, LONG).scrollIntoViewIfNeeded();
await shot(page, '02-desktop-long-name');

await folder(page, 'SHOP-4').getByRole('button', { name: /^Open/ }).click();
await page.waitForTimeout(300);
check('Open hands the folder of the copy to the file manager', opened.length === 1 && opened[0] === clash.root, opened.join() || await folder(page, 'SHOP-4').innerText());

// Retry: first refused by the draft, then merged, with the keyboard only
const branch = () => git(ws, 'rev-parse', 'main');
const before = branch();
const retry = folder(page, 'SHOP-2').getByRole('button', { name: 'Retry integration of SHOP-2' });
await retry.focus();
await page.keyboard.press('Enter');
await folder(page, 'SHOP-2').getByRole('alert').waitFor();
check('a refused retry says why, and the project is untouched', /src\/desk\.js/.test(await folder(page, 'SHOP-2').getByRole('alert').innerText()) && branch() === before);
await shot(page, '03-desktop-retry-refused');
git(ws, 'checkout', '--', 'src/desk.js');
const second = await open(DESKTOP, '/?view=build-history');
await retry.focus();
await page.keyboard.press('Enter');
await page.getByTestId('build-folders-said').getByText('SHOP-2 is merged into main').waitFor();
check('Retry integration merges the saved result into the branch', branch() !== before && git(ws, 'show', 'main:src/till.js').includes('till'));
check('after the merge the focus is on the heading of the list', await page.evaluate(() => document.activeElement?.textContent) === 'Build copies');
await shot(page, '04-desktop-merged');
await second.waitForFunction(() => ![...document.querySelectorAll('[data-testid=build-folder] h4')].some((el) => el.textContent === 'SHOP-2'), null, { timeout: 15_000 }).then(() => check('a second tab sees it without a reload', true), () => check('a second tab sees it without a reload', false));

// Held by the engine itself: what the person reads, and what the next press does
const said = page.getByTestId('build-folders-said');
async function press(code, name = /^Retry integration/) {
  const tip = branch();
  await folder(page, code).getByRole('button', { name }).click();
  await Promise.race([folder(page, code).getByRole('alert').waitFor({ timeout: 90_000 }), said.getByText(code + ' is merged into main').waitFor({ timeout: 90_000 })]);
  await page.waitForTimeout(300);
  return { moved: branch() !== tip, row: await folder(page, code).count() ? await folder(page, code).innerText() : '', said: await said.innerText() };
}
let seen = await press('HELD-REVIEW');
check('branch moved after the review: nothing is merged, the combined version waits', !seen.moved && /Your branch has moved since the review/.test(seen.row), seen.row);
await folder(page, 'HELD-REVIEW').scrollIntoViewIfNeeded();
await shot(page, '12-desktop-approval');
const offered = listWork(ws).find((one) => one.code === 'HELD-REVIEW').hold.commit;
seen = await press('HELD-REVIEW', 'Approve ' + offered.slice(0, 7) + ' and merge HELD-REVIEW');
check('Approve and merge merges exactly the version that was shown', branch() === offered, seen.row + seen.said);
check('the item that stays open is said with its reason', /The item itself stays open\. \S/.test(seen.said) && !/REST|null/.test(seen.said), seen.said);

seen = await press('HELD-CHECKS');
check('a failed check on the combined version holds the merge and is named', !seen.moved && /grep -q open/.test(seen.row), seen.row);
await folder(page, 'HELD-CHECKS').scrollIntoViewIfNeeded();
await shot(page, '13-desktop-checks');
put(ws, 'src/shop-state.txt', 'open\n');
git(ws, 'add', 'src/shop-state.txt');
git(ws, 'commit', '-qm', 'Open');
seen = await press('HELD-CHECKS');
check('with the cause removed the same press merges', seen.moved, seen.row + seen.said);

seen = await press('HELD-UNKNOWN');
check('commands nobody can account for keep holding the merge', !seen.moved && /cannot confirm that every command/.test(seen.row), seen.row);
seen = await press('HELD-COMMANDS');
check('the engine says that every command ended: merged', seen.moved, seen.row + seen.said);

seen = await press('HELD-DOCUMENT');
check('a changed document is named before anything is merged', !seen.moved && /Read the change in docs\/plan\.md/.test(seen.row), seen.row);
await folder(page, 'HELD-DOCUMENT').scrollIntoViewIfNeeded();
await shot(page, '14-desktop-document');
seen = await press('HELD-DOCUMENT');
check('the second press accepts it, and the document of the person stays', seen.moved && readFileSync(join(ws, 'docs/plan.md'), 'utf8') === 'the plan was changed since\n', seen.row + seen.said);
rmSync(join(ws, 'docs/plan.md'));

const hooked = await folder(page, 'HELD-HOOK').innerText();
check('files of a commit hook are named', hooked.includes('After the review a commit hook of the project changed src/hook.js. That version is checked again'), hooked);
await folder(page, 'HELD-HOOK').scrollIntoViewIfNeeded();
await shot(page, '15-desktop-hook');
seen = await press('HELD-HOOK');
check('the version of the hook is merged', seen.moved && git(ws, 'show', 'main:src/hook.js') === 'formatted', seen.row + seen.said);
const later = await page.getByTestId('build-copy').filter({ hasText: 'src/hook.js' }).innerText().catch(() => '');
check('history: the merged run keeps the files of the hook and the open item', /commit hook of the project changed src\/hook\.js/.test(later) && /The item itself stays open/.test(later), later);

// Discard
const long = folder(page, LONG);
const work = listWork(ws).find((one) => one.code === LONG);
await long.getByRole('button', { name: 'Discard the build of ' + LONG }).focus();
await page.keyboard.press('Enter');
const dialog = page.getByRole('dialog');
await dialog.getByText('2 files that are lost:').waitFor();
check('the question names the files', (await dialog.innerText()).includes('src/half.js'));
check('Cancel has the focus', await page.evaluate(() => document.activeElement?.textContent) === 'Cancel');
await shot(page, '05-desktop-discard');
await page.keyboard.press('Enter');
await dialog.waitFor({ state: 'detached' });
check('Enter in the open question deletes nothing', existsSync(work.root) && posts.every((url) => !url.endsWith('discard')));
await page.waitForTimeout(50);
check('the focus is back on Discard', (await page.evaluate(() => document.activeElement?.getAttribute('aria-label')))?.startsWith('Discard the build of') ?? false);
await page.keyboard.press('Enter');
await dialog.getByText('2 files that are lost:').waitFor();
await page.keyboard.press('Escape');
await dialog.waitFor({ state: 'detached' });
check('Escape deletes nothing', existsSync(work.root));
await long.getByRole('button', { name: /^Discard/ }).click();
await dialog.getByText('2 files that are lost:').waitFor();
await dialog.getByRole('button', { name: 'Discard the work' }).dblclick();
await page.getByTestId('build-folders-said').getByText('is deleted').waitFor();
check('Discard deletes the copy, one request for a double press', !existsSync(work.root) && posts.filter((url) => url.endsWith('discard')).length === 1);

// The start question
await page.reload();
await page.getByTestId('build-folders').waitFor();
await all(page);
check('a reload shows the same list', await folder(page, 'SHOP-4').count() === 1 && await folder(page, LONG).count() === 0);
put(ws, 'src/desk.js', 'export const desk = "my draft";\n');
await page.getByTestId('header-overflow-trigger').click();
await page.getByTestId('launch-popover-toggle').click();
await page.getByTestId('launch-bugcode-input').fill('SHOP-30');
await page.getByTestId('launch-submit').click();
await page.getByTestId('start-copy').getByText('works in its own copy of').waitFor({ timeout: 20_000 }).catch(() => {});
const start = await page.getByRole('dialog').innerText().catch(() => '');
check('before a start: own copy, drafts and settings that stay, shared services', /own copy/.test(start) && /1 file with changes/.test(start) && /\.env\.local/.test(start) && /shared/.test(start), start);
await shot(page, '06-desktop-start');
git(ws, 'checkout', '-q', '--detach');
await page.keyboard.press('Escape');
await page.getByTestId('launch-submit').click();
await page.getByRole('dialog').getByRole('alert').waitFor({ timeout: 20_000 }).catch(() => {});
const heldText = await page.getByRole('dialog').innerText().catch(() => '');
check('a start that cannot make a copy is stopped with the reason', /No branch is checked out/.test(heldText) && await page.getByRole('button', { name: /^Confirm/ }).isDisabled(), heldText);
await shot(page, '07-desktop-start-held');
git(ws, 'checkout', '-q', 'main');
await page.close();

// The phone
const phone = await open(PHONE, '/m/builds', '08-phone-list');
check('phone: nothing is wider than the page', Object.values(await wide(phone)).every((n) => n <= 0), JSON.stringify(await wide(phone)));
check('phone: every button is at least 44 px high', (await small(phone)).length === 0, (await small(phone)).join());
check('phone: Open is not offered', await phone.getByTestId('build-folders').getByRole('button', { name: /^Open/ }).count() === 0);
await folder(phone, 'SHOP-8').scrollIntoViewIfNeeded();
await shot(phone, '09-phone-approval');
await folder(phone, 'MANY-10').getByRole('button', { name: /^Discard/ }).tap();
await phone.getByRole('dialog').getByText('1 file that is lost:').waitFor();
await shot(phone, '10-phone-discard');
check('phone: the question fits', await phone.getByRole('dialog').evaluate((el) => { const box = el.getBoundingClientRect(); return box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight; }));
await phone.getByRole('button', { name: 'Cancel' }).tap();
if (pictures) writeFileSync(join(pictures, 'phone-screen-reader.txt'), await phone.getByTestId('build-folders').ariaSnapshot() + '\n');

// The server ends and comes back
const old = server.child;
const gone = new Promise((resolve) => old.once('exit', resolve));
old.kill('SIGTERM');
await gone;
await second.getByTestId('build-folders-error').waitFor({ timeout: 20_000 });
check('server gone: the last rows stay and it is said', await folder(second, 'SHOP-4').count() === 1);
await second.getByTestId('build-folders-error').scrollIntoViewIfNeeded();
await shot(second, '11-desktop-server-gone');
release();
server.child = spawn(process.execPath, ['server/index.js'], { cwd: REPO, stdio: 'ignore',
  env: { ...process.env, HOME: sb.home, COMPOSE_TARGET: ws, PORT: String(server.port), COMPOSE_HOST: '127.0.0.1' } });
await second.getByTestId('build-folders-error').waitFor({ state: 'detached', timeout: 60_000 }).catch(() => {});
check('server back: the list is read again by itself', await second.getByTestId('build-folders-error').count() === 0);
const ended = /Interrupted, not merged|The program ended during this build/; // read from the phase, or written down by the clean-up at the start of the server
await folder(second, 'SHOP-7').getByText(ended).first().waitFor({ timeout: 15_000 }).catch(() => {});
check('a build whose program ended is no longer shown as at work', ended.test(await folder(second, 'SHOP-7').innerText()) && !(await folder(second, 'SHOP-7').innerText()).includes('Compose is at work here.'), await folder(second, 'SHOP-7').innerText());

check('no page error and no request outside the sandbox', errors.length === 0, errors.join(' | '));
await browser.close();
console.log(standIn ? 'STAND-IN: the server has no integrate or discard route yet. The merges and the discard above ran in this script.' : 'The server answered integrate and discard itself.');
console.log(failed ? failed + ' FAILED' : 'ALL PASS');
process.exit(failed ? 1 : 0);
}
