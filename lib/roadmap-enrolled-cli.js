// Preserve explicit legacy path pairs as workspace locators, never write a second catalog.
import { dirname, join } from 'node:path';
import { existsSync, realpathSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { resolveRoadmapPath, resolveFeaturesPath } from './project-paths.js';
import { capture } from './roadmap-reader/snapshot.js';
import { roadmapService } from './roadmap-service.js';

function enrolledRoot(path) {
  if (!existsSync(path)) return null;
  for (let dir = realpathSync(path); dirname(dir) !== dir; dir = dirname(dir)) {
    const manifest = join(dir, '.compose/roadmap-portfolio.json');
    if (existsSync(manifest) && JSON.parse(readFileSync(manifest, 'utf8')).enrollment) return dir;
  }
  return null;
}

export function enrolledCommand(args, roadmap, features) {
  const root = enrolledRoot(roadmap) ?? enrolledRoot(features);
  if (!root) return null;
  if (
    realpathSync(roadmap) !== realpathSync(resolveRoadmapPath(root)) ||
    realpathSync(features) !== realpathSync(resolveFeaturesPath(root))
  )
    throw Error('Roadmap and features must name the same enrolled workspace');
  const [operation, input, target] = args;
  const val = (flag) => {
    const i = args.indexOf(flag);
    if (i < 0) return undefined;
    if (!args[i + 1]?.trim() || args[i + 1].startsWith('--')) throw Error(flag + ' needs a value');
    return args[i + 1].trim();
  };
  const { data } = capture(root,{readOnly:args.includes('--dry-run')});
  const { workspace, project } = data.enrollment;
  const find = (name) => data.features.find((f) => f.code === name || f.legacyId === name);
  const file = operation === 'file';
  const code = file ? input : find(input)?.code;
  if (!code || (!file && (!target || target.startsWith('--')))) throw Error('Supply a current feature and status');
  const values = { status: (file ? (val('--status') ?? 'PLANNED') : target).toUpperCase() };
  if (file) {
    values.description = val('--title');
    if (!values.description || /[\r\n]/.test(values.description)) throw Error('Supply a one-line title');
    if (val('--priority')) values.priority = val('--priority').toUpperCase();
    if (val('--blocks')) throw Error('Add reverse prerequisites separately on their dependent features');
    if (val('--depends'))
      values.dependencies = val('--depends')
        .split(',')
        .map((s) => {
          const id = s.trim();
          return { to_code: find(id)?.code ?? id };
        });
    const filing = {};
    for (const key of ['severity', 'target', 'kind', 'lane', 'came-from', 'source', 'phase'])
      if (val('--' + key)) filing[key] = val('--' + key);
    if (val('--body-file')) filing.body = readFileSync(val('--body-file'), 'utf8');
    if (Object.keys(filing).length) values.filing = filing;
  }
  const command = {
    workspace,
    project,
    code,
    operation: file ? 'create' : 'edit',
    values,
    revision: data.revision,
    request: randomUUID(),
    reason: val('--note') ?? (file ? 'File backlog item ' + code : 'Set ' + code + ' to ' + values.status),
  };
  const preview = roadmapService(root, 'preview', command);
  if (args.includes('--dry-run')) return preview;
  return roadmapService(root, 'apply', { ...command, digest: preview.digest });
}
