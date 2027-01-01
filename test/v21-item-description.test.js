// V2.1 107: the other readers and writers of a description that is not text: the keyword search agents use, and the
// idea editor. A throwaway project; no server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = mkdtempSync(join(tmpdir(), 'test_v21_description_'));
mkdirSync(join(root, '.compose/data'), { recursive: true });
writeFileSync(join(root, '.compose/compose.json'), '{"workspaceId":"test-description"}');
writeFileSync(join(root, '.compose/data/vision-state.json'), JSON.stringify({ connections: [], gates: [], items: [
  { id: 'old', type: 'feature', title: 'Import a list', description: { text: 'quarterly numbers' }, status: 'planned' }] }));
process.env.COMPOSE_TARGET = root;
test.after(() => rmSync(root, { recursive: true, force: true }));

test('keyword search reads an old description that is not text', async () => {
  const { toolGetVisionItems } = await import('../server/compose-mcp-tools.js');
  assert.deepEqual(toolGetVisionItems({ keyword: 'quarterly' }).items.map((item) => item.id), ['old']);
});

test('an idea description that is not text is refused before anything is read or written', async () => {
  const { updateIdea, IdeaboxInvalid } = await import('../lib/fluid/ideabox-ops.js');
  await assert.rejects(updateIdea({}, 'IDEA-1', { description: { text: 'x' } }), IdeaboxInvalid);
});
