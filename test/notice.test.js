import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { helperPackages, ownNotice, packagesOf, renderNotice, THIRD_PARTY_HEADING } from '../scripts/notice.mjs';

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

const CLAUSES = `   4. Redistribution, provided that You meet the following conditions:

      (a) You must give any other recipients a copy of this License; and

      (b) You must cause any modified files to carry prominent notices
          stating that You changed the files; and

      (c) You must retain, in the Source form of any Derivative Works
          that You distribute, all copyright, patent, trademark, and
          attribution notices; and

      (d) If the Work includes a "NOTICE" text file, include a copy.`;

test('only the copyright lines above the terms are lifted: every clause and later notice stays in its place', (t) => {
  const rest = `Apache License\n\n${CLAUSES}\n\n   Copyright 2022 Joe Example\n\nLodash\nCopyright (c) 2016 Jo\n\n${MIT}`;
  const text = renderNotice('', packagesOf(tree(t, { a: { name: 'a', license: 'Apache-2.0', files: { LICENSE: `Copyright (c) 2020 Ann\n\n${rest}` } } })));
  assert.ok(text.includes(`a 1.0.0 (Apache-2.0)\n    Copyright (c) 2020 Ann\n\nLicence text\n\n${rest}\n`), text);
});

test('helper code of the bundler gets its own licence, and unknown helper code stops the build', (t) => {
  const vite = dirname(dirname(tree(t, { vite: { name: 'vite', version: '6.0.0', license: 'MIT', files: { 'LICENSE.md':
    `# Vite core license\nVite is released under the MIT license:\n\nMIT License\n\nCopyright (c) 2019-present, Vee\n\n${MIT}\n\n# Licenses of bundled dependencies\nMany.\n\n## @rollup/plugin-alias, @rollup/plugin-commonjs\nLicense: MIT\n\n> The MIT License (MIT)\n> \n> Copyright (c) 2019 Plugin People\n> \n> ${MIT}\n\n---------------------------------------\n\n## other\nLicense: MIT\n` } } })[0]));
  const text = renderNotice('', helperPackages(['\0vite/preload-helper.js', '\0vite/modulepreload-polyfill.js', '\0commonjsHelpers.js'], vite));
  assert.match(text, /vite 6\.0\.0 \(MIT\)\n    Copyright \(c\) 2019-present, Vee\n/);
  assert.match(text, /@rollup\/plugin-commonjs inside vite 6\.0\.0 \(MIT\)\n    Copyright \(c\) 2019 Plugin People\n/);
  assert.equal(text.split(MIT).length - 1, 1);
  assert.doesNotMatch(text, /Many\.|## other|^>/m);
  assert.deepEqual(helperPackages([], vite), []);
  assert.throws(() => helperPackages(['\0elsewhere/helper.js'], vite), /elsewhere\/helper\.js/);
});

/** The part of the shipped NOTICE that holds the licence of one package. */
const shippedNotice = () => readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../NOTICE'), 'utf8');
const partOf = (name) => shippedNotice().split(`${'-'.repeat(80)}\n`).find((part) => new RegExp(`^${name} \\d.*\\(`, 'm').test(part));

for (const name of ['class-variance-authority', 'dompurify']) {
  test(`the shipped licence of ${name} has its clauses whole and in order`, () => {
    const [entries, terms] = partOf(name).split('Licence text\n');
    assert.doesNotMatch(entries, /You must|patent/);
    assert.match(terms, new RegExp([
      '\\(a\\) You must give any other recipients of the Work or\\s+Derivative Works a copy of this License; and',
      '\\(b\\) You must cause any modified files to carry prominent notices\\s+stating that You changed the files; and',
      '\\(c\\) You must retain, in the Source form of any Derivative Works\\s+that You distribute, all copyright, patent, trademark, and',
      'attribution notices from the Source form of the Work,[^]*?the Derivative Works; and\\s+\\(d\\) If the Work includes a "NOTICE" text file',
    ].join('\\s+')));
  });
}

test('the shipped NOTICE names the packages of the web app and keeps the older MIT notice', () => {
  const text = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../NOTICE'), 'utf8');
  assert.match(ownNotice(text), /^Compose, versions released before 2026-09-25/);
  assert.ok(text.includes(THIRD_PARTY_HEADING));
  for (const name of ['react-dom', '@fontsource-variable/inter', 'tailwindcss', 'dompurify', 'es-toolkit', 'vite']) assert.match(text, new RegExp(`^${name} \\d`, 'm'));
  for (const terms of [/SIL OPEN FONT LICENSE/i, /TERMS AND CONDITIONS FOR USE, REPRODUCTION/, /Lodash/]) assert.match(text, terms);
  assert.ok(!text.includes('DRAFT made'));
});
