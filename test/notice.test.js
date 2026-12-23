import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ownNotice, packagesOf, renderNotice, THIRD_PARTY_HEADING } from '../scripts/notice.mjs';

const MIT = 'Permission is hereby granted, free of charge, to any person obtaining a copy.';

function tree(t, packages) {
  const root = mkdtempSync(join(tmpdir(), 'compose-notice-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return Object.entries(packages).map(([path, { files = {}, ...manifest }]) => {
    const dir = join(root, 'node_modules', path);
    mkdirSync(join(dir, 'esm'), { recursive: true });
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ version: '1.0.0', ...manifest }));
    writeFileSync(join(dir, 'esm/package.json'), '{"type":"module"}');
    writeFileSync(join(dir, 'esm/index.js'), '');
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
    return join(dir, 'esm/index.js');
  });
}

test('equal terms are printed once under each package with its own copyright line', (t) => {
  const files = tree(t, {
    a: { name: 'a', license: 'MIT', files: { LICENSE: `MIT License\n\nCopyright (c) 2020 Ann\n\n${MIT}` } },
    b: { name: 'b', license: 'MIT', files: { 'license.md': `# The MIT License\nCopyright (c) 2021 Bo\n${MIT}`, NOTICE: 'b contains code from c.' } },
    'b/node_modules/a': { name: 'a', version: '2.0.0', license: 'MIT', files: { LICENSE: `MIT License\n\nCopyright (c) 2020 Ann\n\n${MIT}` } },
    '@smartmemory/ours': { name: '@smartmemory/ours', license: 'BUSL-1.1' },
  });
  const text = renderNotice('Our own notice', packagesOf([...files, `${files[0]}?v=1`]));
  assert.ok(text.startsWith('Our own notice\n'));
  assert.match(text, /a 1\.0\.0 \(MIT\)\n    Copyright \(c\) 2020 Ann\na 2\.0\.0 \(MIT\)\n    Copyright \(c\) 2020 Ann\nb 1\.0\.0 \(MIT\)\n    Copyright \(c\) 2021 Bo\n/);
  assert.equal(text.split(MIT).length - 1, 1);
  assert.match(text, /Notice shipped with b\n\nb contains code from c\./);
  assert.doesNotMatch(text, /ours/);
  assert.equal(renderNotice(ownNotice(text), packagesOf(files)), text, 'a second run changes nothing');
});

test('an unknown licence, a missing licence file or a file of no package stops the build by name', (t) => {
  const files = tree(t, {
    strong: { name: 'strong', license: 'GPL-3.0', files: { LICENSE: 'GPL' } },
    silent: { name: 'silent', files: { LICENSE: 'All rights reserved' } },
    bare: { name: 'bare', license: 'MIT' },
  });
  assert.throws(() => renderNotice('', packagesOf(files)), (error) => {
    assert.match(error.message, /strong 1\.0\.0: licence GPL-3\.0 is not on the list/);
    assert.match(error.message, /silent 1\.0\.0: licence not stated is not on the list/);
    assert.match(error.message, /bare 1\.0\.0: no licence file/);
    return true;
  });
  assert.throws(() => packagesOf(['/nowhere/gone.js']), /no package found for bundled files: \/nowhere\/gone\.js/);
});

test('the shipped NOTICE names the packages of the web app and keeps the older MIT notice', () => {
  const text = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../NOTICE'), 'utf8');
  assert.match(ownNotice(text), /^Compose, versions released before 2026-09-25/);
  assert.ok(text.includes(THIRD_PARTY_HEADING));
  for (const name of ['react-dom', '@fontsource-variable/inter', 'tailwindcss', 'dompurify', 'es-toolkit']) assert.match(text, new RegExp(`^${name} \\d`, 'm'));
  for (const terms of [/SIL OPEN FONT LICENSE/i, /TERMS AND CONDITIONS FOR USE, REPRODUCTION/, /Lodash/]) assert.match(text, terms);
  assert.ok(!text.includes('DRAFT made'));
});
