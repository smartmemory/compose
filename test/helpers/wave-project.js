// A source-backed target with two equally long paths through the same producer.
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';

export function waveProject({ enrolled = false } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'test_compose_wave_target_')));
  const put = (name, data) => {
    const path = join(root, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, typeof data === 'string' ? data : JSON.stringify(data));
  };
  const state = () => readdirSync(root, { recursive: true, withFileTypes: true }).filter(item => item.isFile())
    .map(item => join(item.parentPath, item.name)).sort().map(path => [path, readFileSync(path, 'utf8')]);
  const data = [
    ['SHIP-1', 'Ship the change', 15, ['API-1', 'APP-1']],
    ['API-1', 'Serve reports', 20, ['BASE-1']],
    ['APP-1', 'Display reports', 20, ['BASE-1']],
    ['BASE-1', 'Read reports', 5, []],
    ['FREE-1', 'Independent work', 40, []],
  ];
  const change = (id, factors = {}, extra = {}) => {
    const [code, title, remainingMinutes, depends_on] = data.find(row => row[0] === id);
    put('docs/features/' + code + '/feature.json', { code, description: title, status: 'PLANNED',
      priority: id === 'APP-1' ? 'P1' : 'P3',
      ...(enrolled ? { level: 'feature', commitment: id === 'FREE-1' ? 'active' : 'backlog',
        links: depends_on.map(to_code => ({ kind: 'depends_on', to_code })) } : { depends_on }),
      planningFactors: { version: 1, remainingMinutes, ...factors }, ...extra });
  };
  const close = () => rmSync(root, { recursive: true, force: true });
  try {
    put('.compose/compose.json', { workspaceId: 'test-waves', paths: { roadmap: 'ROADMAP.md' } });
    if (enrolled) put('.compose/roadmap-portfolio.json', { version: 1, products: [{ id: 'app', root: '.' }] });
    put('ROADMAP.md', ['| # | Feature | Description | Status |', '|---|---|---|---|',
      ...data.map(([id, title], n) => '| ' + (n + 1) + ' | ' + id + ' | ' + title + ' | PLANNED |')].join('\n'));
    for (const [id] of data) change(id);
    return { root, change, state, close };
  } catch (error) {
    close();
    throw error;
  }
}
