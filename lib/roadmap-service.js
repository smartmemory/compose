import { proposeEnrolledCompletion } from './completion-gate.js';
import { ownership } from './roadmap-reader/membership.js';
import { qualified } from './roadmap-execution.js';
// The host pins the actor, project directories and optional legacy source.
// Both adapters pass only a scoped command and, on commit, its approved digest.
import { bulkService } from './roadmap-bulk.js';
import { openForPlanning } from './roadmap-reader/commitment.js';
import { hostPolicy } from './roadmap-host.js';
import { readFileSync, realpathSync, lstatSync } from 'node:fs';
import { join, relative } from 'node:path';
import { deriveId } from './discover-workspaces.js';
import { capture, readPortfolio } from './roadmap-reader/snapshot.js';
import { checkChange } from './roadmap-model.js';
import { previewImport, checkPreview } from './roadmap-import.js';
import { hash, bytes, journal, locked, persist, settleEnrollment } from './roadmap-journal.js';
import { roadmapGit, checkpoint, keptInGit, NOT_IN_GIT } from './roadmap-git.js';
import { _internals } from './feature-writer.js';

function fields(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some((k) => !keys.includes(k)))
    throw Error('Unexpected command fields');
}
function scope(root, input) {
  const policy = hostPolicy(root);
  if (
    !policy ||
    policy.root !== root ||
    !policy.actor?.trim() ||
    policy.workspace !== input.workspace ||
    deriveId({ root }).id !== policy.workspace ||
    !Object.hasOwn(policy.projects, input.project)
  )
    throw Error('Roadmap access denied');
  const rules = ownership(root);
  return {
    ...policy.projects[input.project],
    root,
    membershipDigest: rules.member ? hash(rules.member) : undefined,
    assertOwned: code => rules.assert(qualified(input.project, code)),
    verifyMembership() {
      if (hash(ownership(root).member) !== hash(rules.member)) throw Error('Roadmap membership changed');
    },
    actor: policy.actor,
    policy: hash({ ...policy, activity: undefined, ...(rules.member ? { membership: rules.member } : {}) }),
    retryPolicy: hash({ ...policy, activity: undefined, root: undefined }),
  };
}
function destination(root, command, access, catalog) {
  const { project, code } = command;
  if (!catalog) throw Error('Portfolio required');
  const selected = catalog.portfolio.projects.find((p) => p.id === project);
  if (!selected) throw Error('Unknown project');
  const product = catalog.portfolio.products.find((p) => p.id === selected.product);
  const dir = join(root, product.root, selected.records);
  if (relative(root, dir) !== access.records || realpathSync(dir) !== dir) throw Error('Project binding changed');
  const folder = join(dir, code);
  if (lstatSync(folder, { throwIfNoEntry: false }) && realpathSync(folder) !== folder)
    throw Error('Unsafe feature location');
  return join(folder, 'feature.json');
}

// Recovery is limited to the same writer and destinations as an ordinary
// filing. The host can rebind a moved workspace or change its reviewer.
export function filingAccess(root, event, catalog) {
  const access = scope(root, event);
  if (access.membershipDigest || event.membershipDigest) throw Error('Roadmap membership changed');
  if (!Array.isArray(event.changes) || !event.changes.length) throw Error('Invalid pending filing');
  for (const { code, path } of event.changes) {
    if (!/^[A-Z][A-Z0-9-]{0,158}[A-Z0-9]$/.test(code)) throw Error('Invalid filing code');
    access.assertOwned(code);
    const file = destination(root, { project: event.project, code }, access, catalog);
    if (relative(root, file) !== path) throw Error('Project binding changed');
  }
  return access;
}

function propose(command, access, catalog, log, old, idea, person) {
  const { workspace, project, code, operation, values, sourceId, undo } = command;
  const { config, plans } = catalog;
  const plan = plans.find((p) => p.project === project);
  const previous = JSON.parse(old);
  const existing = plan.items.find((i) => i.code === code);
  if (hash(existing ?? null) !== hash(previous)) throw Error('Record changed');
  let next, source, after;
  if (operation === 'undo') {
    const last = log.events.findLast((e) => e.project === project && (e.code === code || e.changes?.some(c => c.code === code)));
    if (!last || last.request !== undo || last.after !== old || last.operation === 'undo')
      throw Error('Cannot undo changed record');
    if (last.operation === 'complete' && access.completion?.approve !== true)
      throw Error('Completion approval required for reversal');
    if (last.operation === 'kill' && !person) throw Error('This item was killed, and that is final. Make a new item for more work.');
    if (previous?.promotedFrom && !last.before) throw Error('Linked idea must retain its feature');
    after = last.before;
    next = JSON.parse(after);
  } else if (operation === 'complete') {
    if (config.enrollment?.workspace !== workspace || config.enrollment.project !== project)
      throw Error('Completion requires the enrolled project');
    ({next, source} = proposeEnrolledCompletion(access.root, command, access, previous));
    after = JSON.stringify(next, null, 2) + '\n';
  } else if (operation === 'kill') {
    fields(values, []);
    if (!_internals.TRANSITIONS[previous?.status]?.includes('KILLED')) throw Error('Only open work can be killed');
    next = { ...previous, status: 'KILLED' };
    after = JSON.stringify(next, null, 2) + '\n';
  } else {
    fields(values, [
      'level',
      'description',
      'parent',
      'priority',
      ...(['edit', 'create'].includes(operation) ? ['commitment', 'planningFactors'] : []),
      'status',
      'dependencies',
      ...(operation === 'edit' ? ['dependencyEdit'] : []),
      'build_requirements',
      ...(operation === 'import' ? ['aliases'] : []),
      ...(operation === 'create' ? ['filing'] : []),
    ]);
    if (previous && operation !== 'edit')
      throw Error(`${code} is already on the roadmap. Choose another code, or open ${code} there.`);
    if (!previous && operation === 'edit') throw Error(`${code} is not on the roadmap. Check the code, or add it as a new entry.`);
    if (values.filing !== undefined) {
      fields(values.filing, ['kind', 'target', 'severity', 'lane', 'came-from', 'phase', 'source', 'body']);
      if (Object.values(values.filing).some((v) => typeof v !== 'string')) throw Error('Invalid filing metadata');
    }
    const { dependencies, dependencyEdit, ...patch } = values;
    next = { code, status: 'PLANNED', level: 'feature', links: [], ...previous, ...patch };
    if (idea) {
      if (operation !== 'create' || typeof idea !== 'string' || !/^IDEA-[A-Za-z0-9.-]+$/.test(idea))
        throw Error('Invalid idea origin');
      next.promotedFrom = idea;
    }
    if (dependencyEdit !== undefined) {
      fields(dependencyEdit, ['action', 'project', 'code']);
      const edit = dependencyEdit;
      if (
        dependencies !== undefined ||
        !['remove', 'add'].includes(edit.action) ||
        typeof edit.project !== 'string' ||
        typeof edit.code !== 'string'
      )
        throw Error('Invalid dependency edit');
      const hit = (link) =>
        link.kind === 'depends_on' && link.to_code === edit.code && (link.to_project ?? project) === edit.project;
      if (edit.action === 'remove') {
        if (!next.links.some(hit)) throw Error('Dependency changed');
        next.links = next.links.filter((link) => !hit(link));
      } else {
        next.links = [
          ...next.links,
          {
            kind: 'depends_on',
            to_code: edit.code,
            ...(edit.project === project ? {} : { to_project: edit.project }),
          },
        ];
      }
    }
    if (dependencies !== undefined) {
      if (!Array.isArray(dependencies)) throw Error('Expected dependencies');
      for (const edge of dependencies) fields(edge, ['to_code', 'to_project', 'strength', 'note']);
      next.links = [
        ...next.links.filter((l) => l.kind !== 'depends_on'),
        ...dependencies.map((l) => ({ ...l, kind: 'depends_on' })),
      ];
    }
    if (operation === 'edit' && next.planningFactors === null) delete next.planningFactors;
    if (next.parent === null) delete next.parent;
    if (operation === 'create' && (next.status !== 'PLANNED' || next.commitment === 'active'))
      throw Error('Create backlog work first, then select it separately');
    if (operation === 'edit' && values.commitment !== undefined && !openForPlanning(next))
      throw Error('Select only open work');
    if (
      config.enrollment &&
      previous?.status === 'PLANNED' &&
      next.status === 'IN_PROGRESS' &&
      previous.commitment !== 'active'
    )
      throw Error('Select the item in the active plan before starting work');
    if (
      previous &&
      next.status !== previous.status &&
      (!_internals.TRANSITIONS[previous.status]?.includes(next.status) ||
        ['KILLED', 'COMPLETE', 'SUPERSEDED'].includes(next.status))
    )
      throw Error('Lifecycle transition requires separate approval');
    if (operation === 'import') {
      if (!access.source || realpathSync(access.source) !== access.source) throw Error('Migration denied');
      const data = capture(access.source).data;
      const dest = { config, sourceProject: data.project, peers: plans.filter((p) => p !== plan) };
      const preview = previewImport(plan, data, new Map([[sourceId, next]]), dest);
      checkPreview(plan, data, preview, dest);
      source = { ...preview.changes[0].source, revision: data.revision, preview: preview.digest };
    }
    if (hash(previous) === hash(next)) throw Error('No change');
    after = JSON.stringify(next, null, 2) + '\n';
  }
  if (next && (next.code !== code || Buffer.byteLength(after) > 1024 * 1024)) throw Error('Invalid record');
  const before = plans.map((p) => ({ ...p }));
  plan.items = plan.items.filter((i) => i.code !== code);
  if (next) plan.items.push(next);
  checkChange(workspace, config, before, plans);
  return { after, source };
}

function receipt({ workspace, project, code, sequence, request, ts, checksum, operation }) {
  return { workspace, project, code, sequence, request, ts, checksum, operation };
}
export function writableProjects(root, data) {
  if (!data.portfolio) return [];
  root = realpathSync(root);
  return data.portfolio.projects
    .filter(({ id: project }) => {
      try {
        const command = { workspace: data.workspace, project, code: 'CHECK-1' };
        destination(root, command, scope(root, command), data);
        return true;
      } catch (error) {
        if (error.message !== 'Roadmap access denied')
          console.warn(
            '[roadmap] Write binding unavailable for project',
            project,
            error.code ?? 'invalid configuration',
          );
        return false;
      }
    })
    .map((p) => p.id);
}

export function completionReview(root, data) {
  if (!data?.enrollment) return;
  try {
    const { workspace, project } = data.enrollment;
    const { completion } = scope(realpathSync(root), {workspace, project});
    if (completion?.repositories)
      return { repositories: Object.keys(completion.repositories), approve: completion.approve === true,
        ...(!keptInGit(realpathSync(root)) && { missing: NOT_IN_GIT }) };
  } catch { /* The reader works without local write authority. */ }
}

export function roadmapService(root, mode, input) {
  if (['bulk-edit', 'bulk-undo', 'file-proposal'].includes(input?.operation))
    return bulkService(root, mode, input, { fields, scope, destination });
  return execute(root, mode, input);
}

/**
 * A person's Kill of an item, with the reason (server/item-record-write.js). Not reachable through roadmap_apply, whose
 * callers may not end an item. `undo` is for the caller whose own save failed.
 */
export function killRecord(root, command) {
  const send = (step) => execute(root, 'apply', { ...step, digest: execute(root, 'preview', step, undefined, true).digest }, undefined, true);
  send({ ...command, operation: 'kill', values: {} });
  return { undo: () => send({ ...command, operation: 'undo', request: `${command.request}-undo`, undo: command.request }) };
}

// The typed idea link and the roadmap origin share a stable request. A failed
// projection or second record write can resume without creating another item.
export function prepareBacklog(root, idea, code, { title, dependencies } = {}) {
  root = realpathSync(root);
  const config = JSON.parse(bytes(join(root, '.compose', 'roadmap-portfolio.json')));
  if (!config?.enrollment) return null;
  const { workspace, project } = config.enrollment;
  const command = {
    workspace,
    project,
    code,
    operation: 'create',
    request: 'ideabox-' + hash(idea.handle),
    values: { description: title ?? idea.title, commitment: 'backlog', ...(dependencies?.length && { dependencies }) },
    reason: 'Promote ' + idea.handle + ' to backlog',
  };
  const access = scope(root, command);
  const preview = execute(root, 'preview', command, idea.handle);
  return {
    featurePath: join(root, access.records, code),
    workspace, project,
    committed: !!preview.committed,
    revision: preview.committed ? preview.receipt.checksum : preview.digest,
    approved: preview.digest,
    apply() {
      if (!preview.committed) execute(root, 'apply', { ...command, digest: preview.digest }, idea.handle);
    },
  };
}

function execute(root, mode, input, idea, person) {
  root = realpathSync(root);
  fields(input, [
    'workspace',
    'project',
    'request',
    'code',
    'reason',
    'operation',
    'values',
    'sourceId',
    'revision',
    'undo',
    ...(mode === 'apply' ? ['digest'] : []),
  ]);
  const { digest, ...command } = input;
  const { workspace, project, request, code, reason, operation } = command;
  if (
    typeof project !== 'string' ||
    typeof workspace !== 'string' ||
    !['preview', 'apply'].includes(mode) ||
    !['create', 'edit', 'import', 'undo', 'complete', ...(person ? ['kill'] : [])].includes(operation) ||
    typeof code !== 'string' ||
    !/^[A-Z][A-Z0-9-]{0,158}[A-Z0-9]$/.test(code) ||
    typeof request !== 'string' ||
    !/^[a-zA-Z0-9._-]{1,128}$/.test(request) ||
    typeof reason !== 'string' ||
    !reason.trim() ||
    reason.length > 800 ||
    (operation === 'undo') !== Object.hasOwn(command, 'undo') ||
    (operation === 'undo') === Object.hasOwn(command, 'values') ||
    (operation === 'import') !== Object.hasOwn(command, 'sourceId')
  )
    throw Error('Invalid roadmap command');
  const access = scope(root, command);
  if (operation === 'complete' && mode === 'apply' && access.completion?.approve !== true)
    throw Error('Completion approval authority required');
  const fingerprint = hash(idea ? [access.policy, command, idea] : [access.policy, command]);
  // Only a completed request can match across physical checkouts. A new
  // preview and every pending intent still bind to this exact host.
  const retryFingerprint = hash([access.retryPolicy, command, idea]);
  function run(log) {
    const existing = log.events.find((e) => e.request === request);
    if (existing) {
      if (
        (existing.fingerprint !== fingerprint && existing.retryFingerprint !== retryFingerprint) ||
        (mode === 'apply' && existing.digest !== digest)
      )
        throw Error('Request conflict');
      if (mode === 'apply') roadmapGit(root, log, existing.request);
      return { committed: true, receipt: receipt(existing), ...(idea && { digest: existing.digest }) };
    }
    access.assertOwned(code);
    // Said before anyone approves: what the approval would refuse is refused here already.
    if (operation === 'complete' && mode === 'preview' && !roadmapGit(root, log)) throw Error(NOT_IN_GIT);
    const catalog = readPortfolio(root);
    const file = destination(root, command, access, catalog);
    let body = log.pending;
    if (body) {
      if (
        mode !== 'apply' ||
        body.digest !== digest ||
        body.fingerprint !== fingerprint ||
        body.path !== relative(root, file)
      )
        throw Error('Pending request requires exact retry');
      // A crash before installing the replacement still requires a fresh, identical plan.
      if (bytes(file) === body.before) {
        const base = hash([catalog.config, catalog.plans, catalog.features, log.events.at(-1)?.checksum]);
        const { after, source } = propose(command, access, catalog, log, body.before, undefined, person);
        if (hash({ fingerprint, base, before: body.before, after, source }) !== digest)
          throw Error('Pending preview changed');
      }
    } else {
      if (command.revision !== undefined && capture(root).data.revision !== command.revision)
        throw Error('Plan revision changed');
      const before = bytes(file);
      const base = hash([catalog.config, catalog.plans, catalog.features, log.events.at(-1)?.checksum]);
      const { after, source } = propose(command, access, catalog, log, before, idea, person);
      const expected = hash({ fingerprint, base, before, after, source });
      if (mode === 'preview')
        return {
          workspace,
          project,
          code,
          request,
          operation,
          reason,
          source,
          before: JSON.parse(before),
          after: JSON.parse(after),
          digest: expected,
        };
      if (digest !== expected) throw Error('Preview changed');
      body = {
        workspace,
        project,
        code,
        operation,
        request,
        reason,
        actor: access.actor,
        ...(access.membershipDigest && {membershipDigest:access.membershipDigest}),
        fingerprint,
        retryFingerprint,
        digest,
        before,
        after,
        source,
        path: relative(root, file),
        ts: new Date().toISOString(),
        sequence: log.events.length + 1,
        previous: log.events.at(-1)?.checksum ?? null,
      };
    }
    const store = roadmapGit(root, log);
    if (
      store &&
      (store.records !== access.records ||
        store.enrollment.workspace !== workspace ||
        store.enrollment.project !== project)
    )
      throw Error('Roadmap Git baseline changed');
    if (operation === 'complete' && !store) throw Error(NOT_IN_GIT);
    access.verifyMembership();
    const event = persist(root, file, log, body, () => {
      const verified = readPortfolio(root);
      if (destination(root, command, access, verified) !== file) throw Error('Destination changed');
    });
    if (store) checkpoint(store, event);
    return { committed: true, receipt: receipt(event) };
  }
  if (mode === 'preview') {
    const log = journal(root);
    if (!log.pending) return run(log);
    if (idea) throw Error('Pending roadmap change. Recover before promoting.');
  }
  return locked(root, (log) => run(log.pending ? settleEnrollment(root, log, readPortfolio(root)) : log));
}
