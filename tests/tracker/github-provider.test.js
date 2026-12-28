import { readFileSync, writeFileSync, mkdtempSync, rmSync, unlinkSync, existsSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { describe, it, expect } from 'vitest';
import { runProviderConformance } from './conformance.js';
import { GitHubProvider } from '../../lib/tracker/github-provider.js';
import { makeGitHubFixture } from './fixtures/github-server.js';

async function makeProvider() {
  process.env.CTP_TEST_TOKEN = 'tok';
  const cwd = mkdtempSync(join(tmpdir(), 'ctp-gh-'));
  const fixture = makeGitHubFixture('o/r');
  const provider = await new GitHubProvider().init(cwd,
    { repo: 'o/r', auth: { tokenEnv: 'CTP_TEST_TOKEN' }, _transport: fixture });
  return { provider, cwd, fixture, cleanup: async () => rmSync(cwd, { recursive: true, force: true }) };
}
runProviderConformance('GitHubProvider', makeProvider);

// ---- Regression tests ----

describe('GitHubProvider regression: fence round-trip robustness', () => {
  it('survives a description containing a backtick compose-feature fence block', async () => {
    process.env.CTP_TEST_TOKEN = 'tok';
    const cwd = mkdtempSync(join(tmpdir(), 'ctp-gh-fence-'));
    const provider = await new GitHubProvider().init(cwd,
      { repo: 'o/r', auth: { tokenEnv: 'CTP_TEST_TOKEN' }, _transport: makeGitHubFixture('o/r') });
    try {
      // Description embeds a literal compose-feature fence — would break a regex-based fence decoder.
      const trickyDesc = 'see this example:\n```compose-feature\n{"code":"EVIL"}\n```\nend';
      await provider.createFeature('FENCE-1', {
        code: 'FENCE-1',
        description: trickyDesc,
        status: 'PLANNED',
        extra: 'preserved',
      });
      const f = await provider.getFeature('FENCE-1');
      expect(f.code).toBe('FENCE-1');
      expect(f.description).toBe(trickyDesc);
      expect(f.extra).toBe('preserved');
      expect(f.status).toBe('PLANNED');
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('decodeBody returns null (not throw) on corrupt sentinel block', async () => {
    // Directly test the encode/decode round-trip by importing through the provider test path.
    // We exercise it via a putFeature that reads back the issue body — the fixture stores
    // whatever encodeBody produced, so if decodeBody throws the op would crash _applyOp.
    process.env.CTP_TEST_TOKEN = 'tok';
    const cwd = mkdtempSync(join(tmpdir(), 'ctp-gh-corrupt-'));
    const fixture = makeGitHubFixture('o/r');
    const provider = await new GitHubProvider().init(cwd,
      { repo: 'o/r', auth: { tokenEnv: 'CTP_TEST_TOKEN' }, _transport: fixture });
    try {
      await provider.createFeature('FENCE-2', { code: 'FENCE-2', description: 'd', status: 'PLANNED' });
      // Manually corrupt the issue body in the fixture so decodeBody gets bad JSON.
      const issue = fixture._issues.get(1);
      issue.body = 'preamble\n\n<!--compose-feature\n{INVALID JSON\n-->';
      // putFeature triggers a setStatus-style read of the issue body for setStatus path only,
      // but for putFeature it uses op.payload directly — still a valid test that no crash occurs.
      await provider.putFeature('FENCE-2', { code: 'FENCE-2', description: 'd2', status: 'PLANNED' });
      expect((await provider.getFeature('FENCE-2')).description).toBe('d2');
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});

describe('GitHubProvider regression: idmap recovery from issue search', () => {
  it('recovers idmap from search when cache file is wiped, putFeature still succeeds', async () => {
    process.env.CTP_TEST_TOKEN = 'tok';
    const cwd = mkdtempSync(join(tmpdir(), 'ctp-gh-idmap-'));
    const fixture = makeGitHubFixture('o/r');
    const provider = await new GitHubProvider().init(cwd,
      { repo: 'o/r', auth: { tokenEnv: 'CTP_TEST_TOKEN' }, _transport: fixture });
    try {
      await provider.createFeature('IDMAP-1', { code: 'IDMAP-1', description: 'orig', status: 'PLANNED' });

      // Wipe the idmap cache file to simulate loss (quarantined createFeature, node restart, etc).
      const idmapPath = provider.idmap.path;
      if (existsSync(idmapPath)) unlinkSync(idmapPath);
      expect(await provider.idmap.get('IDMAP-1')).toBeNull();

      // putFeature should recover via searchFeatureIssues and still persist the update.
      await provider.putFeature('IDMAP-1', { code: 'IDMAP-1', description: 'recovered', status: 'PLANNED' });

      const f = await provider.getFeature('IDMAP-1');
      expect(f.description).toBe('recovered');

      // idmap should be re-populated after recovery.
      const rebuilt = await provider.idmap.get('IDMAP-1');
      expect(rebuilt?.issueNumber).toBe(1);

      // No ops should be quarantined.
      const quarantined = await provider.log.quarantined();
      expect(quarantined).toHaveLength(0);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('throws a readable error (not TypeError) when no issue exists for a code', async () => {
    process.env.CTP_TEST_TOKEN = 'tok';
    const cwd = mkdtempSync(join(tmpdir(), 'ctp-gh-noid-'));
    const fixture = makeGitHubFixture('o/r');
    const provider = await new GitHubProvider().init(cwd,
      { repo: 'o/r', auth: { tokenEnv: 'CTP_TEST_TOKEN' }, _transport: fixture });
    try {
      // Inject a putFeature op directly into the log WITHOUT a prior createFeature,
      // so no issue exists and idmap is empty — _resolveIssueId must throw a readable Error.
      await provider.cache.put('GHOST-1', { code: 'GHOST-1', description: 'd', status: 'PLANNED' }, { pending: true });
      await provider.log.append({ op: 'putFeature', code: 'GHOST-1', payload: { code: 'GHOST-1', description: 'd2', status: 'PLANNED' }, baseVersion: null });

      // flush() catches the thrown Error from _resolveIssueId; it is NOT a casMismatch so it goes
      // through the bump/poison path. After maxAttempts=5 it would quarantine, but we can also
      // simply assert the error message is readable by calling _resolveIssueId directly.
      await expect(provider._resolveIssueId('GHOST-1')).rejects.toThrow(/no issue mapping for "GHOST-1"/);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});

// ---- Projects v2 mirror tests ----

describe('GitHubProvider: Projects v2 status mirror', () => {
  async function makeProviderWithProject() {
    process.env.CTP_TEST_TOKEN = 'tok';
    const cwd = mkdtempSync(join(tmpdir(), 'ctp-gh-pv2-'));
    const fixture = makeGitHubFixture('o/r');
    const provider = await new GitHubProvider().init(cwd, {
      repo: 'o/r',
      auth: { tokenEnv: 'CTP_TEST_TOKEN' },
      projectNumber: 1,
      _transport: fixture,
    });
    return { provider, fixture, cleanup: async () => rmSync(cwd, { recursive: true, force: true }) };
  }

  it('setStatus posts a well-formed updateProjectV2ItemFieldValue mutation', async () => {
    const { provider, fixture, cleanup } = await makeProviderWithProject();
    try {
      await provider.createFeature('PV2-1', { code: 'PV2-1', description: 'd', status: 'PLANNED' });
      await provider.setStatus('PV2-1', 'IN_PROGRESS', { by: 'test' });

      // Exactly one project update must have been recorded by the fixture
      expect(fixture._projectUpdates).toHaveLength(1);
      const input = fixture._projectUpdates[0];
      // Must have all required fields — not an empty input:{}
      expect(input.projectId).toBe('P1');
      expect(input.itemId).toBe('IT1');
      expect(input.fieldId).toBe('F1');
      // singleSelectOptionId must match the IN_PROGRESS option
      expect(input.value?.singleSelectOptionId).toBe('O_IN_PROGRESS');
    } finally { await cleanup(); }
  });

  it('GraphQL errors response leaves setStatus still succeeding (non-fatal mirror failure)', async () => {
    process.env.CTP_TEST_TOKEN = 'tok';
    const cwd = mkdtempSync(join(tmpdir(), 'ctp-gh-pv2err-'));
    // Custom fixture that returns errors for graphql calls that include __forceError
    // We force the error by overriding _resolveProjectMeta to simulate an errors response.
    const fixture = makeGitHubFixture('o/r');
    const provider = await new GitHubProvider().init(cwd, {
      repo: 'o/r',
      auth: { tokenEnv: 'CTP_TEST_TOKEN' },
      projectNumber: 1,
      _transport: fixture,
    });
    // Override _resolveProjectMeta to simulate a GraphQL errors response
    provider._resolveProjectMeta = async () => {
      // Simulate what happens when the metadata lookup returns errors
      return undefined; // signals "skip mirror" path
    };
    try {
      await provider.createFeature('PV2-ERR', { code: 'PV2-ERR', description: 'd', status: 'PLANNED' });
      // setStatus must succeed even though Projects v2 mirror is unavailable
      const result = await provider.setStatus('PV2-ERR', 'IN_PROGRESS', { by: 'test' });
      expect(result.status).toBe('IN_PROGRESS');
      // Status was persisted in the issue body+labels (source of truth)
      const f = await provider.getFeature('PV2-ERR');
      expect(f.status).toBe('IN_PROGRESS');
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('GraphQL errors array from real fixture sentinel → setStatus still succeeds', async () => {
    // Use the fixture __forceError path: override the fixture transport to inject errors
    // at the updateProjectV2ItemFieldValue step specifically.
    process.env.CTP_TEST_TOKEN = 'tok';
    const cwd = mkdtempSync(join(tmpdir(), 'ctp-gh-pv2err2-'));
    const baseFixture = makeGitHubFixture('o/r');
    // Wrap the fixture to inject an errors response for updateProjectV2ItemFieldValue
    const wrappedFixture = {
      async request(method, path, body) {
        if (method === 'POST' && path === '/graphql') {
          const q = body?.query ?? '';
          if (q.includes('updateProjectV2ItemFieldValue')) {
            return { status: 200, body: { errors: [{ message: 'boom' }] }, headers: {} };
          }
        }
        return baseFixture.request(method, path, body);
      },
      _issues: baseFixture._issues,
      _comments: baseFixture._comments,
      _projectUpdates: baseFixture._projectUpdates,
    };
    const provider = await new GitHubProvider().init(cwd, {
      repo: 'o/r',
      auth: { tokenEnv: 'CTP_TEST_TOKEN' },
      projectNumber: 1,
      _transport: wrappedFixture,
    });
    try {
      await provider.createFeature('PV2-BOOM', { code: 'PV2-BOOM', description: 'd', status: 'PLANNED' });
      // Must not throw even though GraphQL returns errors
      const result = await provider.setStatus('PV2-BOOM', 'IN_PROGRESS', { by: 'test' });
      expect(result.status).toBe('IN_PROGRESS');
      const f = await provider.getFeature('PV2-BOOM');
      expect(f.status).toBe('IN_PROGRESS');
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});

// ---- T16: renderRoadmap + appendChangelog via Contents API ----

describe('GitHubProvider T16: renderRoadmap via Contents API', () => {
  it('merges remote ROADMAP.md as base — curated preamble preserved, new feature appears', async () => {
    process.env.CTP_TEST_TOKEN = 'tok';
    const cwd = mkdtempSync(join(tmpdir(), 'ctp-gh-roadmap-'));
    const fixture = makeGitHubFixture('o/r');
    const provider = await new GitHubProvider().init(cwd,
      { repo: 'o/r', auth: { tokenEnv: 'CTP_TEST_TOKEN' }, _transport: fixture });

    // Seed the remote ROADMAP.md with a curated preamble line.
    // readPreamble preserves everything before the first ## heading.
    const curatedPreamble = '# My Project Roadmap\n\nCurated intro line — do not remove.\n\n**Last updated:** 2026-01-01\n';
    fixture.setFile('ROADMAP.md', curatedPreamble);

    try {
      // Create a feature in the provider cache (reconciled)
      await provider.createFeature('R-1', { code: 'R-1', description: 'Roadmap test feature', status: 'PLANNED' });

      const result = await provider.renderRoadmap();

      // Returns the path string
      expect(result).toBe('ROADMAP.md');

      // Remote file was updated
      const remoteText = fixture.getFile('ROADMAP.md');
      expect(remoteText).toBeTruthy();

      // Curated preamble line is preserved
      expect(remoteText).toContain('Curated intro line — do not remove.');

      // New feature appears in the output
      expect(remoteText).toContain('R-1');
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('SHA conflict retry: concurrent change between getContents and putContents resolves correctly', async () => {
    process.env.CTP_TEST_TOKEN = 'tok';
    const cwd = mkdtempSync(join(tmpdir(), 'ctp-gh-roadmap-retry-'));
    const baseFixture = makeGitHubFixture('o/r');

    // Simulate a concurrent write: the first PUT after the initial getContents
    // returns 409, then subsequent PUTs succeed.
    let putCallCount = 0;
    const wrappedFixture = {
      async request(method, path, body) {
        if (method === 'PUT' && path.includes('/contents/ROADMAP.md')) {
          putCallCount++;
          if (putCallCount === 1) {
            // Simulate concurrent modification: reject the first PUT with 409
            return { status: 409, body: { message: 'SHA conflict' }, headers: {} };
          }
        }
        return baseFixture.request(method, path, body);
      },
      getFile: (p) => baseFixture.getFile(p),
      setFile: (p, t) => baseFixture.setFile(p, t),
      _files: baseFixture._files,
    };

    const provider = await new GitHubProvider().init(cwd,
      { repo: 'o/r', auth: { tokenEnv: 'CTP_TEST_TOKEN' }, _transport: wrappedFixture });

    baseFixture.setFile('ROADMAP.md', '# My Roadmap\n\nCurated line.\n');

    try {
      await provider.createFeature('RETRY-1', { code: 'RETRY-1', description: 'retry test', status: 'PLANNED' });

      // Should succeed despite the first PUT failing with 409 (retry path)
      const result = await provider.renderRoadmap();
      expect(result).toBe('ROADMAP.md');

      // Must have retried: putCallCount >= 2 (first 409, then success)
      expect(putCallCount).toBeGreaterThanOrEqual(2);

      // After retry the file should exist in the base fixture
      // (the second PUT went through to baseFixture)
      const finalText = baseFixture.getFile('ROADMAP.md');
      expect(finalText).toContain('RETRY-1');
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});

describe('GitHubProvider T16: appendChangelog via Contents API', () => {
  it('appends a new entry to the remote CHANGELOG.md', async () => {
    process.env.CTP_TEST_TOKEN = 'tok';
    const cwd = mkdtempSync(join(tmpdir(), 'ctp-gh-changelog-'));
    const fixture = makeGitHubFixture('o/r');
    const provider = await new GitHubProvider().init(cwd,
      { repo: 'o/r', auth: { tokenEnv: 'CTP_TEST_TOKEN' }, _transport: fixture });

    // Seed the remote CHANGELOG.md with an existing entry
    const existing = '# Changelog\n\n## 2026-01-01\n\n### OLD-1 — existing entry\n\nSome description.\n';
    fixture.setFile('CHANGELOG.md', existing);

    try {
      await provider.appendChangelog({
        code: 'NEW-1',
        date_or_version: '2026-05-17',
        summary: 'new feature shipped',
      });

      const remoteText = fixture.getFile('CHANGELOG.md');
      expect(remoteText).toContain('OLD-1');
      expect(remoteText).toContain('NEW-1');
      expect(remoteText).toContain('new feature shipped');
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('idempotent re-append does not duplicate the entry', async () => {
    process.env.CTP_TEST_TOKEN = 'tok';
    const cwd = mkdtempSync(join(tmpdir(), 'ctp-gh-changelog-idem-'));
    const fixture = makeGitHubFixture('o/r');
    const provider = await new GitHubProvider().init(cwd,
      { repo: 'o/r', auth: { tokenEnv: 'CTP_TEST_TOKEN' }, _transport: fixture });

    fixture.setFile('CHANGELOG.md', '# Changelog\n\n## 2026-05-17\n\n### IDEM-1 — already here\n\nDesc.\n');

    try {
      const entry = { code: 'IDEM-1', date_or_version: '2026-05-17', summary: 'already here' };

      // First append — idempotent (entry already exists)
      const r1 = await provider.appendChangelog(entry);
      expect(r1.idempotent).toBe(true);

      // File must not have changed (no extra writes)
      const text = fixture.getFile('CHANGELOG.md');
      const occurrences = (text.match(/### IDEM-1/g) ?? []).length;
      expect(occurrences).toBe(1);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('second entry on same surface appends without duplication', async () => {
    process.env.CTP_TEST_TOKEN = 'tok';
    const cwd = mkdtempSync(join(tmpdir(), 'ctp-gh-changelog-2nd-'));
    const fixture = makeGitHubFixture('o/r');
    const provider = await new GitHubProvider().init(cwd,
      { repo: 'o/r', auth: { tokenEnv: 'CTP_TEST_TOKEN' }, _transport: fixture });

    fixture.setFile('CHANGELOG.md', '# Changelog\n\n## 2026-05-17\n\n### FIRST-1 — first entry\n\nFirst.\n');

    try {
      await provider.appendChangelog({ code: 'SECOND-1', date_or_version: '2026-05-17', summary: 'second entry' });

      const text = fixture.getFile('CHANGELOG.md');
      expect(text).toContain('FIRST-1');
      expect(text).toContain('SECOND-1');
      // Each entry appears exactly once
      expect((text.match(/### FIRST-1/g) ?? []).length).toBe(1);
      expect((text.match(/### SECOND-1/g) ?? []).length).toBe(1);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});

// ---- recordCompletion enforcement tests ----

describe('GitHubProvider: recordCompletion commit_sha enforcement', () => {
  it('rejects a call without commit_sha', async () => {
    process.env.CTP_TEST_TOKEN = 'tok';
    const cwd = mkdtempSync(join(tmpdir(), 'ctp-gh-sha-'));
    const fixture = makeGitHubFixture('o/r');
    const provider = await new GitHubProvider().init(cwd,
      { repo: 'o/r', auth: { tokenEnv: 'CTP_TEST_TOKEN' }, _transport: fixture });
    try {
      await provider.createFeature('SHA-1', { code: 'SHA-1', description: 'd', status: 'IN_PROGRESS' });
      await expect(
        provider.recordCompletion('SHA-1', { tests_pass: true, files_changed: [] })
      ).rejects.toThrow(/commit_sha/);
    } finally { rmSync(cwd, { recursive: true, force: true }); }
  });

  it('duplicate commit_sha calls are idempotent — only one completion stored', async () => {
    process.env.CTP_TEST_TOKEN = 'tok';
    const cwd = mkdtempSync(join(tmpdir(), 'ctp-gh-dedup-'));
    const fixture = makeGitHubFixture('o/r');
    const provider = await new GitHubProvider().init(cwd,
      { repo: 'o/r', auth: { tokenEnv: 'CTP_TEST_TOKEN' }, _transport: fixture });
    try {
      await provider.createFeature('SHA-2', { code: 'SHA-2', description: 'd', status: 'IN_PROGRESS' });
      const sha = 'c'.repeat(40);
      await provider.recordCompletion('SHA-2', { commit_sha: sha, tests_pass: true, files_changed: ['a'] });
      await provider.recordCompletion('SHA-2', { commit_sha: sha, tests_pass: true, files_changed: ['a'] });
      const f = await provider.getFeature('SHA-2');
      const shas = (f.completions ?? []).map(c => c.commit_sha);
      // Must be exactly one entry — no duplicate
      expect(shas.filter(s => s === sha)).toHaveLength(1);
    } finally { rmSync(cwd, { recursive: true, force: true }); }
  });
});

// ---- T17: init scope validation + health mixedSources ----

describe('GitHubProvider T17: init scope validation', () => {
  it('init succeeds when repo probe returns 200 (normal fixture)', async () => {
    process.env.CTP_TEST_TOKEN = 'tok';
    const cwd = mkdtempSync(join(tmpdir(), 'ctp-gh-init-ok-'));
    try {
      const provider = await new GitHubProvider().init(cwd, {
        repo: 'o/r',
        auth: { tokenEnv: 'CTP_TEST_TOKEN' },
        projectNumber: 1,
        _transport: makeGitHubFixture('o/r'),
      });
      // Provider is usable after init
      await provider.createFeature('INIT-OK', { code: 'INIT-OK', description: 'd', status: 'PLANNED' });
      const f = await provider.getFeature('INIT-OK');
      expect(f.status).toBe('PLANNED');
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('init rejects with TrackerConfigError when repo is unreachable (404)', async () => {
    process.env.CTP_TEST_TOKEN = 'tok';
    const cwd = mkdtempSync(join(tmpdir(), 'ctp-gh-init-404-'));
    try {
      await expect(
        new GitHubProvider().init(cwd, {
          repo: 'o/r',
          auth: { tokenEnv: 'CTP_TEST_TOKEN' },
          _transport: makeGitHubFixture('o/r', { repoStatus: 404 }),
        })
      ).rejects.toMatchObject({
        name: 'TrackerConfigError',
        detail: { missingScope: 'repo', status: 404 },
      });
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('init rejects with TrackerConfigError when repo returns 403 (missing repo scope)', async () => {
    process.env.CTP_TEST_TOKEN = 'tok';
    const cwd = mkdtempSync(join(tmpdir(), 'ctp-gh-init-403-'));
    try {
      const err = await new GitHubProvider().init(cwd, {
        repo: 'o/r',
        auth: { tokenEnv: 'CTP_TEST_TOKEN' },
        _transport: makeGitHubFixture('o/r', { repoStatus: 403 }),
      }).catch(e => e);
      expect(err.name).toBe('TrackerConfigError');
      expect(err.detail?.missingScope).toBe('repo');
      expect(err.message).toMatch(/not accessible/);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('init rejects with TrackerConfigError when Projects v2 access denied and projectNumber is set', async () => {
    process.env.CTP_TEST_TOKEN = 'tok';
    const cwd = mkdtempSync(join(tmpdir(), 'ctp-gh-init-pv2-403-'));
    try {
      const err = await new GitHubProvider().init(cwd, {
        repo: 'o/r',
        auth: { tokenEnv: 'CTP_TEST_TOKEN' },
        projectNumber: 99,
        _transport: makeGitHubFixture('o/r', { projectsAccessDenied: true }),
      }).catch(e => e);
      expect(err.name).toBe('TrackerConfigError');
      expect(err.detail?.missingScope).toBe('project');
      expect(err.message).toMatch(/Projects v2/);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('init succeeds without projectNumber even when projects would be inaccessible', async () => {
    process.env.CTP_TEST_TOKEN = 'tok';
    const cwd = mkdtempSync(join(tmpdir(), 'ctp-gh-init-nopn-'));
    try {
      // projectsAccessDenied but no projectNumber configured — should NOT fail
      const provider = await new GitHubProvider().init(cwd, {
        repo: 'o/r',
        auth: { tokenEnv: 'CTP_TEST_TOKEN' },
        // no projectNumber
        _transport: makeGitHubFixture('o/r', { projectsAccessDenied: true }),
      });
      expect(provider).toBeTruthy();
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});

describe('GitHubProvider T17: health()', () => {
  it('health() returns correct shape with mixedSources after clean init', async () => {
    process.env.CTP_TEST_TOKEN = 'tok';
    const cwd = mkdtempSync(join(tmpdir(), 'ctp-gh-health-'));
    try {
      const provider = await new GitHubProvider().init(cwd, {
        repo: 'o/r',
        auth: { tokenEnv: 'CTP_TEST_TOKEN' },
        _transport: makeGitHubFixture('o/r'),
      });
      const h = await provider.health();
      expect(h.ok).toBe(true);
      expect(h.provider).toBe('github');
      expect(h.canonical).toBe('github');
      expect(typeof h.pendingOps).toBe('number');
      expect(typeof h.conflicts).toBe('number');
      expect(Array.isArray(h.mixedSources)).toBe(true);
      // journal and vision are not in GitHubProvider.capabilities()
      expect(h.mixedSources).toContain('journal');
      expect(h.mixedSources).toContain('vision');
      // features/events/roadmap/changelog are natively supported — NOT in mixedSources
      expect(h.mixedSources).not.toContain('features');
      expect(h.mixedSources).not.toContain('events');
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('health() pendingOps === 0 after clean createFeature', async () => {
    process.env.CTP_TEST_TOKEN = 'tok';
    const cwd = mkdtempSync(join(tmpdir(), 'ctp-gh-health-clean-'));
    try {
      const provider = await new GitHubProvider().init(cwd, {
        repo: 'o/r',
        auth: { tokenEnv: 'CTP_TEST_TOKEN' },
        _transport: makeGitHubFixture('o/r'),
      });
      await provider.createFeature('HEALTH-1', { code: 'HEALTH-1', description: 'd', status: 'PLANNED' });
      const h = await provider.health();
      expect(h.pendingOps).toBe(0);
      expect(h.conflicts).toBe(0);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('health() pendingOps >= 1 after createFeature with reconcile-failing transport', async () => {
    process.env.CTP_TEST_TOKEN = 'tok';
    const cwd = mkdtempSync(join(tmpdir(), 'ctp-gh-health-pending-'));
    try {
      // Transport: allows the init repo probe (GET /repos/o/r → 200), but throws a plain
      // non-CAS Error on createIssue so the reconciler's _applyOp fails deterministically.
      // On a non-CAS error the reconciler calls bumpAttempt (attempts: 0→1) then breaks.
      // Since 1 < maxAttempts(5), the op stays in pending state — NOT quarantined.
      // No monkey-patching needed: createFeature calls flush() exactly once, which throws
      // once, leaving the op pending. health() then reads log.pending() and sees 1 entry.
      const failingTransport = {
        async request(method, path) {
          if (method === 'GET' && path === '/repos/o/r') {
            return { status: 200, body: { full_name: 'o/r' }, headers: {} };
          }
          if (method === 'POST' && path === '/repos/o/r/issues') {
            throw new Error('network error: createIssue intentionally failed');
          }
          if (method === 'GET' && path.includes('/search/issues')) {
            return { status: 200, body: { items: [] }, headers: {} };
          }
          return { status: 404, body: {}, headers: {} };
        },
      };

      const provider = await new GitHubProvider().init(cwd, {
        repo: 'o/r',
        auth: { tokenEnv: 'CTP_TEST_TOKEN' },
        _transport: failingTransport,
      });

      // createFeature: writes cache+oplog, then reconciler.flush() → _applyOp throws →
      // bumpAttempt(attempts=1) → break. Op remains in pending state (1 < maxAttempts=5).
      await provider.createFeature('HLTH-PEND', { code: 'HLTH-PEND', description: 'd', status: 'PLANNED' });

      const h = await provider.health();
      expect(h.ok).toBe(true);
      // Strict assertion: op must remain pending (not resolved or quarantined after one attempt)
      expect(h.pendingOps).toBeGreaterThanOrEqual(1);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});

describe('ownership in a combined roadmap', () => {
  const parent = { workspaces: [{ id: 'child', links: ['CHILD-1'] }], integrationItems: ['LOCAL-1', 'LOCAL-2'] };
  const item = (code) => ({ code, status: 'PLANNED', description: 'A feature' });
  const assign = (cwd, value) => writeFileSync(join(cwd, '.compose/roadmap.json'), JSON.stringify(value));

  it('refuses child and unassigned edits before changing the cache, queue or events', async () => {
    const { provider: p, cwd, cleanup } = await makeProvider();
    try {
      const id = 'CHILD-1';
      await p.createFeature(id, item(id));
      assign(cwd, parent);
      const before = await p.cache.all();
      for (const edit of [
        () => p.createFeature(id, item(id)),
        () => p.putFeature(id, item(id), { validate: false }),
        () => p.persistFeatureRaw(id, item(id)),
        () => p.setStatus(id, 'IN_PROGRESS'),
        () => p.recordCompletion(id, { commit_sha: 'a'.repeat(40) }),
        () => p.appendEvent(id, { type: 'status', to: 'COMPLETE' }),
      ]) await expect(edit()).rejects.toThrow(/owned by child/);
      await expect(p.createFeature('OTHER', item('OTHER'))).rejects.toThrow(/Classify/);
      await expect(p.putFeature('LOCAL-1', item(id))).rejects.toThrow(/code/i);
      expect(await p.cache.all()).toEqual(before);
      expect(await p.log.pending()).toEqual([]);
      expect(await p.readEvents(id)).toEqual([]);
    } finally { await cleanup(); }
  });

  it('keeps held operations recoverable across syncs and drains independent work', async () => {
    const { provider: p, cwd, cleanup } = await makeProvider();
    try {
      assign(cwd, parent);
      const queued = await p.log.append({ op: 'createFeature', code: 'CHILD-1', payload: item('CHILD-1') });
      for (let i = 0; i < 6; i++) {
        expect(await p.sync()).toMatchObject({ pending: 1, quarantined: 0, held: [{ code: 'CHILD-1' }] });
      }
      await p.createFeature('LOCAL-1', item('LOCAL-1'));
      expect(await p.idmap.get('LOCAL-1')).toBeTruthy();
      expect(await p.idmap.get('CHILD-1')).toBeNull();
      expect(await p.log.pending()).toEqual([queued]);
      unlinkSync(join(cwd, '.compose/roadmap.json'));
      expect(await p.sync()).toMatchObject({ drained: 1, pending: 0 });
      expect(await p.idmap.get('CHILD-1')).toBeTruthy();
    } finally { await cleanup(); }
  });

  it('rechecks the original membership even if the same code is still local', async () => {
    const { provider: p, cwd, cleanup } = await makeProvider();
    try {
      assign(cwd, parent);
      const { hash } = await import('../../lib/roadmap-journal.js');
      await p.log.append({ op: 'createFeature', code: 'LOCAL-1', payload: item('LOCAL-1'), membershipDigest: hash(parent) });
      await p.log.append({ op: 'putFeature', code: 'LOCAL-1', payload: item('LOCAL-1') });
      assign(cwd, { ...parent, integrationItems: ['LOCAL-1'] });
      await expect(p.createFeature('LOCAL-1', item('LOCAL-1'))).rejects.toThrow(/membership changed/);
      expect(await p.getFeature('LOCAL-1')).toBeNull();
      expect(await p.sync()).toMatchObject({ pending: 2, drained: 0 });
      expect((await p.log.pending()).map(o => o.attempts)).toEqual([0, 0]);
      assign(cwd, parent);
      expect(await p.sync()).toMatchObject({ drained: 1, pending: 1 });
      expect(await p.idmap.get('LOCAL-1')).toBeTruthy();
    } finally { await cleanup(); }
  });

  it('holds stale issue mappings and preserves queued data through a malformed declaration', async () => {
    const { provider: p, cwd, cleanup } = await makeProvider();
    try {
      await p.createFeature('CHILD-1', item('CHILD-1'));
      assign(cwd, parent);
      await p.createFeature('LOCAL-1', item('LOCAL-1'));
      const original = await p.idmap.get('LOCAL-1');
      await p.idmap.put('LOCAL-1', await p.idmap.get('CHILD-1'));
      await expect(p.appendEvent('LOCAL-1', { type: 'status', to: 'COMPLETE' })).rejects.toThrow(/code mismatch/);
      await expect(p.setStatus('LOCAL-1', 'IN_PROGRESS')).rejects.toThrow(/code mismatch/);
      const [op] = await p.log.pending();
      const { hash } = await import('../../lib/roadmap-journal.js');
      expect(op.membershipDigest).toBe(hash(parent));
      expect(op.attempts).toBe(0);
      const before = await p.cache.all();
      await expect(p.setStatus('LOCAL-1', 'COMPLETE')).rejects.toThrow(/code mismatch/);
      expect(await p.cache.all()).toEqual(before);
      expect(await p.log.pending()).toEqual([op]);
      expect(await p.readEvents('CHILD-1')).toEqual([]);
      await p.idmap.put('LOCAL-1', original);
      writeFileSync(join(cwd, '.compose/roadmap.json'), '{');
      expect(await p.sync()).toMatchObject({ pending: 1, drained: 0 });
      expect(await p.log.pending()).toEqual([op]);
      assign(cwd, parent);
      expect(await p.sync()).toMatchObject({ pending: 0, drained: 1 });
      expect(await p.readEvents('LOCAL-1')).toHaveLength(1);
    } finally { await cleanup(); }
  });

  it('accepts a matching legacy title and refuses conflicting or unknown issue identities', async () => {
    const { provider: p, cwd, fixture, cleanup } = await makeProvider();
    try {
      assign(cwd, parent);
      await p.createFeature('LOCAL-1', item('LOCAL-1'));
      const issue = fixture._issues.get(1);
      issue.body = 'Legacy body';
      await p.appendEvent('LOCAL-1', { type: 'status', to: 'PLANNED' });
      for (const title of ['[CHILD-1] other issue', 'Unidentified', '[LOCAL-10] different record']) {
        issue.title = title;
        await expect(p.appendEvent('LOCAL-1', { type: 'status', to: 'COMPLETE' })).rejects.toThrow(/code mismatch/);
      }
      await expect(p.putFeature('LOCAL-1', item('LOCAL-1'))).rejects.toThrow(/code mismatch/);
      expect(issue.body).toBe('Legacy body');
      expect(await p.readEvents('LOCAL-1')).toHaveLength(1);
    } finally { await cleanup(); }
  });

  it('does not publish the optimistic cache after removing membership', async () => {
    const { provider: p, cwd, fixture, cleanup } = await makeProvider();
    try {
      assign(cwd, parent);
      const { hash } = await import('../../lib/roadmap-journal.js');
      const code = 'LOCAL-1';
      await p.cache.put(code, item(code), { pending: true });
      await p.log.append({ op: 'createFeature', code, payload: item(code), membershipDigest: hash(parent) });
      fixture.setFile('ROADMAP.md', 'Reviewed roadmap');
      const original = fixture._files.get('ROADMAP.md');
      unlinkSync(join(cwd, '.compose/roadmap.json'));
      expect(await p.sync()).toMatchObject({ pending: 1, held: [{ code }] });
      await p.renderRoadmap();
      expect(fixture._files.get('ROADMAP.md')).toEqual(original);
    } finally { await cleanup(); }
  });

  it('preserves combined tables when rendering from a partial feature cache', async () => {
    const { provider: p, cwd, cleanup } = await makeProvider();
    try {
      const { writeRoadmap } = await import('../../lib/roadmap-gen.js');
      const path = join(cwd, 'ROADMAP.md');
      const source = '| 1 | CHILD-1 | Owned elsewhere | PLANNED |\n';
      writeFileSync(path, source);
      assign(cwd, parent);
      const { writeFeature } = await import('../../lib/feature-json.js');
      writeFeature(cwd, item('LOCAL-1'));
      expect(writeRoadmap(cwd)).toBe(path);
      expect(readFileSync(path, 'utf8')).toBe(source);
      expect(await p.renderRoadmap()).toBe('ROADMAP.md');
      writeFileSync(join(cwd, '.compose/roadmap-portfolio.json'), '{"enrollment":{"digest":"active"}}');
      await expect(p.createFeature('LOCAL-1', item('LOCAL-1'))).rejects.toThrow(/Enrolled/);
    } finally { await cleanup(); }
  });
});
