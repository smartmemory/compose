// The plan project with the tracker on, plus one hand-made item that no file backs (so it can be deleted), for 046.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gitSync } from './git-sandbox.js';
import { preparePlanProject } from './v21-plan-paths-project.js';

export function prepareItemProject(root) {
  preparePlanProject(root);
  const configFile = join(root, '.compose', 'compose.json');
  const config = JSON.parse(readFileSync(configFile, 'utf8'));
  config.capabilities.lifecycle = true;
  // The prepared roadmap is hand-written "### ID" entries; this is the setting that says so.
  config.roadmap = { narrative: true };
  writeFileSync(configFile, JSON.stringify(config, null, 2) + '\n');
  mkdirSync(join(root, '.compose', 'data'), { recursive: true });
  writeFileSync(join(root, '.compose', 'data', 'vision-state.json'), JSON.stringify({
    items: [{ id: 'note-legal', type: 'task', title: 'Check the region list with legal', status: 'planned', phase: 'planning', files: [] }],
    connections: [], gates: [],
  }, null, 2) + '\n');
  const git = (...args) => gitSync(root, ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args]);
  git('add', '-A', '-f');
  git('commit', '-qm', 'tracker on, one hand note');
}
