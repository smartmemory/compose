import React, { useState } from 'react';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { render, fireEvent, screen } from '@testing-library/react';
import { execFileSync } from 'node:child_process';
import { projectRoadmap } from '../../lib/roadmap-reader/relationships.js';
import { catalog } from '../../src/components/roadmap/reader/model.js';
import { Feature } from '../../src/components/roadmap/reader/Feature.jsx';

it('moves between a canonical parent and a task while keeping hierarchy out of prerequisites', () => {
  const root = mkdtempSync(join(tmpdir(), 'compose-reader-hierarchy-'));
  try {
    for (const item of [
      { code: 'WORK-1', level: 'feature' },
      { code: 'STEP-1', level: 'task', parent: 'WORK-1', aliases: ['WORK-1a'] },
    ]) {
      const dir = join(root, 'docs/features', item.code);
      mkdirSync(dir, { recursive: true });
      const record = { description: item.code, status: 'PLANNED', links: [], ...item };
      writeFileSync(join(dir, 'feature.json'), JSON.stringify(record));
    }
    // Load the server module in Node so the schema resolves relative to its file URL.
    const read =
      "import { capture } from './lib/roadmap-reader/snapshot.js'; console.log(JSON.stringify(capture(process.argv[1]).data))";
    const snapshot = execFileSync(process.execPath, ['--input-type=module', '-e', read, root], { encoding: 'utf8' });
    const data = projectRoadmap(JSON.parse(snapshot));
    const index = catalog(data.features);
    function Inspector() {
      const [{ item }, go] = useState({ item: 'WORK-1' });
      return <Feature data={data} go={go} index={index} selected={index.resolve(item)} />;
    }
    const view = render(<Inspector />);
    try {
      fireEvent.click(screen.getByText('Child items (1)'));
      fireEvent.click(screen.getByRole('button', { name: 'Task · STEP-1' }));
      expect(screen.getByText('Also known as WORK-1a')).toBeTruthy();
      expect(screen.getByText('Requires · 0')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Parent · WORK-1' }));
      expect(screen.getByText('WORK-1 · Selected')).toBeTruthy();
      expect(screen.getByText('Unlocks · 0')).toBeTruthy();
    } finally {
      view.unmount();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
