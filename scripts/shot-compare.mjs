#!/usr/bin/env node
// COMP-MONITOR-SLICE-EXP-1 E0: screenshot comparison against a reference folder.
// usage: node scripts/shot-compare.mjs --routes routes.json --ref <dir> [--base <url>] [--threshold 0.5] [--out <dir>] [--write-ref]
//   routes.json: [{ "name": "monitor", "url": "monitor/index.html" }, ...]  (url is joined to --base; absolute URLs pass)
//   reference files: <ref>/<name>-<width>-<theme>.png, widths 1440 768 390, themes dark light.
//   threshold: allowed share of differing pixels, in percent (default 0.5). A missing reference, a size mismatch or a
//   capture error is a miss. One line per shot; exit 1 on any miss. --write-ref captures the references instead.
import { chromium } from '@playwright/test';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';
import fs from 'node:fs';
import path from 'node:path';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i < 0 ? d : (process.argv[i + 1]?.startsWith('--') || i + 1 >= process.argv.length ? true : process.argv[i + 1]); };
const routes = JSON.parse(fs.readFileSync(arg('routes'), 'utf8'));
const ref = arg('ref');
const base = arg('base', '');
const limit = Number(arg('threshold', 0.5));
const out = arg('out', fs.mkdtempSync(path.join(process.env.SM_SCRATCH_ROOT || process.env.TMPDIR || '.', 'shots-')));
const writeRef = arg('write-ref', false) === true;
if (!routes || !ref) { console.error('need --routes and --ref'); process.exit(2); }
fs.mkdirSync(ref, { recursive: true });
fs.mkdirSync(out, { recursive: true });

const WIDTHS = [1440, 768, 390];
const THEMES = ['dark', 'light'];
const browser = await chromium.launch();
let misses = 0;
for (const r of routes) {
  for (const theme of THEMES) {
    const ctx = await browser.newContext({ colorScheme: theme, viewport: { width: 1440, height: 900 }, timezoneId: 'UTC', locale: 'en-GB', reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    for (const w of WIDTHS) {
      const id = `${r.name}-${w}-${theme}`;
      let line;
      try {
        await page.setViewportSize({ width: w, height: 900 });
        await page.goto(/^[a-z]+:/.test(r.url) ? r.url : base + r.url);
        await page.waitForLoadState('networkidle');
        const shot = await page.screenshot({ fullPage: false });
        const refFile = path.join(ref, id + '.png');
        fs.writeFileSync(path.join(out, id + '.png'), shot);
        if (writeRef) { fs.writeFileSync(refFile, shot); line = `WROTE ${id}`; }
        else if (!fs.existsSync(refFile)) { misses++; line = `MISS ${id} no reference`; }
        else {
          const a = PNG.sync.read(fs.readFileSync(refFile)); const b = PNG.sync.read(shot);
          if (a.width !== b.width || a.height !== b.height) { misses++; line = `MISS ${id} size ${a.width}x${a.height} vs ${b.width}x${b.height}`; }
          else {
            const diff = new PNG({ width: a.width, height: a.height });
            const n = pixelmatch(a.data, b.data, diff.data, a.width, a.height, { threshold: 0.1 });
            const pct = (100 * n) / (a.width * a.height);
            if (pct > limit) { misses++; fs.writeFileSync(path.join(out, id + '.diff.png'), PNG.sync.write(diff)); }
            line = `${pct > limit ? 'MISS' : 'PASS'} ${id} diff ${pct.toFixed(3)}% (limit ${limit}%)`;
          }
        }
      } catch (e) { misses++; line = `MISS ${id} ${String(e.message).split('\n')[0]}`; }
      console.log(line);
    }
    await ctx.close();
  }
}
await browser.close();
process.exit(misses ? 1 : 0);
