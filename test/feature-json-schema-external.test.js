// tree-wide: reads every record under docs/features
/**
 * feature-json-schema-external.test.js — contract test for the external
 * link variant added to contracts/feature-json.schema.json
 * (COMP-MCP-XREF-SCHEMA #15, task T002).
 *
 * Asserts: schema compiles via the real SchemaValidator (Ajv draft-07,
 * ajv-formats), both link variants validate, malformed externals reject,
 * and a real existing feature.json still validates (no regression).
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readdirSync, readFileSync, existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

import { validateProject } from '../lib/feature-validator.js';

import { SchemaValidator } from '../server/schema-validator.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FEATURE_JSON_SCHEMA = resolve(__dirname, '..', 'contracts', 'feature-json.schema.json');

function validator() {
  // Throws if the new if/then/allOf does not compile.
  return new SchemaValidator(FEATURE_JSON_SCHEMA);
}

const ok = (v, links) => v.validateRoot({ code: 'X-1', links });
const link = (extra) => [{ ...extra }];

describe('feature-json schema — compiles', () => {
  test('SchemaValidator constructs (schema compiles, no Ajv error)', () => {
    assert.doesNotThrow(() => validator());
  });
});

describe('feature-json schema — accepts', () => {
  const v = validator();

  test('optional triageConfidence accepts the closed vocabulary', () => {
    for (const triageConfidence of ['high', 'medium', 'low']) {
      assert.equal(v.validateRoot({ code: 'X-1', triageConfidence }).valid, true);
    }
  });

  test('same-project link (kind+to_code)', () => {
    assert.equal(ok(v, link({ kind: 'depends_on', to_code: 'COMP-X' })).valid, true);
  });

  test('same-project link tolerates extra keys (stays permissive)', () => {
    assert.equal(ok(v, link({ kind: 'depends_on', to_code: 'COMP-X', legacyExtra: 1 })).valid, true);
  });

  test('external github', () => {
    assert.equal(ok(v, link({ kind: 'external', provider: 'github', repo: 'o/n', issue: 7 })).valid, true);
  });

  test('external local', () => {
    assert.equal(ok(v, link({ kind: 'external', provider: 'local', repo: 'compose', to_code: 'COMP-MCP-VALIDATE' })).valid, true);
  });

  test('external github with push:true (COMP-ROADMAP-XREF-PUSH opt-in)', () => {
    assert.equal(ok(v, link({ kind: 'external', provider: 'github', repo: 'o/n', issue: 7, expect: 'closed', push: true })).valid, true);
  });

  test('external github with expect_labels (COMP-ROADMAP-XREF-PUSH-2)', () => {
    assert.equal(ok(v, link({ kind: 'external', provider: 'github', repo: 'o/n', issue: 7, push: true, expect_labels: ['done'] })).valid, true);
  });

  test('external url', () => {
    assert.equal(ok(v, link({ kind: 'external', provider: 'url', url: 'https://x.example/a' })).valid, true);
  });

  for (const p of ['jira', 'linear', 'notion', 'obsidian']) {
    test(`external reserved provider ${p} (url-class, requires url)`, () => {
      assert.equal(ok(v, link({ kind: 'external', provider: p, url: `https://x.example/${p}` })).valid, true);
    });
  }
});

describe('feature-json schema — rejects', () => {
  const v = validator();

  test('triageConfidence rejects values outside the closed vocabulary', () => {
    assert.equal(v.validateRoot({ code: 'X-1', triageConfidence: 'certain' }).valid, false);
  });

  test('external github missing issue', () => {
    assert.equal(ok(v, link({ kind: 'external', provider: 'github', repo: 'o/n' })).valid, false);
  });

  test('external missing provider', () => {
    assert.equal(ok(v, link({ kind: 'external', url: 'https://x.example' })).valid, false);
  });

  test('external github push must be boolean, not string', () => {
    assert.equal(ok(v, link({ kind: 'external', provider: 'github', repo: 'o/n', issue: 7, push: 'true' })).valid, false);
  });

  test('expect_labels rejected on a local link (github-only)', () => {
    assert.equal(ok(v, link({ kind: 'external', provider: 'local', repo: 'compose', to_code: 'COMP-X', expect_labels: ['done'] })).valid, false);
  });

  test('expect_labels item must be a non-empty string', () => {
    assert.equal(ok(v, link({ kind: 'external', provider: 'github', repo: 'o/n', issue: 7, expect_labels: [''] })).valid, false);
    assert.equal(ok(v, link({ kind: 'external', provider: 'github', repo: 'o/n', issue: 7, expect_labels: [5] })).valid, false);
  });

  test('external url with non-uri url', () => {
    assert.equal(ok(v, link({ kind: 'external', provider: 'url', url: 'not a uri' })).valid, false);
  });

  test('reserved provider missing url', () => {
    assert.equal(ok(v, link({ kind: 'external', provider: 'jira' })).valid, false);
  });

  test('same-project link missing kind is rejected (no widening regression)', () => {
    assert.equal(ok(v, link({ to_code: 'COMP-X' })).valid, false);
  });

  test('link missing kind with no to_code is rejected', () => {
    assert.equal(ok(v, link({ note: 'orphan' })).valid, false);
  });
});

describe('feature-json schema — no regression on real feature.json', () => {
  // Regression contract: any feature.json that was valid under the OLD links
  // shape (kind ∈ old enum + to_code present, or no links) MUST still validate
  // under the new schema. Files that were already schema-dirty (link kinds
  // outside even the old enum, e.g. COMP-BMAD) were never valid and are out of
  // scope for this feature — excluded, not asserted, not "fixed" here.
  const OLD_KINDS = new Set(['surfaced_by', 'blocks', 'depends_on', 'follow_up', 'supersedes', 'related']);
  const wasValidUnderOldLinks = (obj) => {
    if (!Array.isArray(obj.links)) return true;
    return obj.links.every(
      (l) => l && OLD_KINDS.has(l.kind) && typeof l.to_code === 'string',
    );
  };

  test('every previously-valid real feature.json still validates (no regression)', () => {
    const v = validator();
    const featuresDir = resolve(__dirname, '..', 'docs', 'features');
    const dirs = readdirSync(featuresDir, { withFileTypes: true }).filter((d) => d.isDirectory());
    let asserted = 0;
    for (const d of dirs) {
      const fp = join(featuresDir, d.name, 'feature.json');
      if (!existsSync(fp)) continue;
      let obj;
      try { obj = JSON.parse(readFileSync(fp, 'utf8')); } catch { continue; }
      if (!wasValidUnderOldLinks(obj)) continue; // pre-existing dirty, not our regression
      const r = v.validateRoot(obj);
      assert.equal(
        r.valid, true,
        `${d.name}/feature.json was valid under old links shape but now fails: ${JSON.stringify(r.errors)}`,
      );
      asserted++;
    }
    assert.ok(asserted > 0, 'expected at least one previously-valid real feature.json to assert against');
  });
});

describe('#16 carrier parity — roadmap-citation and feature-json-link consumed identically', () => {
  test('a url-class ref via both carriers yields the same XREF_URL_UNCHECKED finding', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'xref-parity-'));
    mkdirSync(join(cwd, '.compose', 'data'), { recursive: true });
    // Carrier 1: roadmap citation (anon row).
    writeFileSync(join(cwd, 'ROADMAP.md'), [
      '# R', '', '## Phase 1: X', '',
      '| # | Feature | Description | Status |',
      '|---|---------|-------------|--------|',
      '| 1 | XR-PAR-1 | via citation <!-- xref: jira https://j.example/AB-1 --> | PLANNED |',
    ].join('\n'));
    // Carrier 2: feature.json kind:"external" link.
    const fdir = join(cwd, 'docs', 'features', 'XR-PAR-2');
    mkdirSync(fdir, { recursive: true });
    writeFileSync(join(fdir, 'feature.json'), JSON.stringify({
      code: 'XR-PAR-2', status: 'PLANNED',
      links: [{ kind: 'external', provider: 'jira', url: 'https://j.example/AB-1' }],
    }));
    const r = await validateProject(cwd, {});
    const unchecked = r.findings.filter((f) => f.kind === 'XREF_URL_UNCHECKED');
    const fromCitation = unchecked.find((f) => f.source === 'roadmap-citation');
    const fromLink = unchecked.find((f) => f.source === 'feature-json-link');
    assert.ok(fromCitation, 'roadmap-citation carrier produced XREF_URL_UNCHECKED');
    assert.ok(fromLink, 'feature-json-link carrier produced XREF_URL_UNCHECKED');
    assert.equal(fromCitation.severity, 'info');
    assert.equal(fromLink.severity, 'info');
    rmSync(cwd, { recursive: true, force: true });
  });
});


describe('schema provider registration and derive_expect scope', () => {
  const v = validator();
  for (const provider of ['github', 'forgejo']) {
    const base = { kind: 'external', provider, repo: 'owner/repo', issue: 7 };
    test(`${provider}: accepts optional tracker fields and booleans`, () => {
      for (const extra of [{}, { derive_expect: true }, { derive_expect: false },
        { push: true, expect: 'open', expect_labels: ['tracked'], derive_expect: true },
        { push: false, expect: 'closed', expect_labels: [] }]) {
        assert.equal(ok(v, link({ ...base, ...extra })).valid, true);
      }
    });
    test(`${provider}: rejects invalid tracker fields`, () => {
      for (const extra of [
        { repo: undefined }, { repo: 'owner' }, { repo: 'ow#ner/repo' }, { repo: 'o/r/x' },
        { issue: undefined }, { issue: 0 }, { issue: -1 }, { issue: 1.5 }, { issue: '7' },
        { expect: 'COMPLETE' }, { push: 'true' }, { expect_labels: 'done' },
        { expect_labels: [''] }, { expect_labels: [5] },
        { derive_expect: 'true' }, { derive_expect: 1 }, { derive_expect: null },
      ]) {
        assert.equal(ok(v, link({ ...base, ...extra })).valid, false, JSON.stringify(extra));
      }
    });
  }
  for (const provider of ['local', 'url', 'jira', 'linear', 'notion', 'obsidian']) {
    test(`${provider}: rejects derive_expect and expect_labels`, () => {
      const target = provider === 'local' ? { repo: 'compose', to_code: 'COMP-X', expect: 'COMPLETE' }
        : { url: 'https://example.com' };
      const base = { kind: 'external', provider, ...target };
      assert.equal(ok(v, link(base)).valid, true);
      for (const derive_expect of [true, false, null, 'true']) {
        assert.equal(ok(v, link({ ...base, derive_expect })).valid, false);
      }
      assert.equal(ok(v, link({ ...base, expect_labels: ['done'] })).valid, false);
    });
  }
});
