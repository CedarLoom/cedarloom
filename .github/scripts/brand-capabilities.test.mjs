import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const root = new URL('../../', import.meta.url);
const file = JSON.parse(readFileSync(new URL('brand/capabilities.json', root), 'utf8'));

test('brand/capabilities.json: version, then capabilities of id, one sentence and owner', () => {
  assert.deepEqual(Object.keys(file), ['version', 'capabilities']);
  assert.ok(Number.isInteger(file.version) && file.version >= 1);
  assert.ok(Array.isArray(file.capabilities) && file.capabilities.length > 0);
  const ids = new Set();
  for (const item of file.capabilities) {
    assert.deepEqual(Object.keys(item), ['id', 'text', 'owner'], JSON.stringify(item));
    assert.match(item.id, /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/);
    assert.ok(!ids.has(item.id), `duplicate id ${item.id}`);
    ids.add(item.id);
    // One sentence: a capital first, one full stop, at the end.
    assert.match(item.text, /^[A-Z][^.]*\.$/, item.id);
    // The owner is a plugin of this repository or the CLI package.
    const plugin = `plugins/${item.owner}/.claude-plugin/plugin.json`;
    assert.ok(item.owner === JSON.parse(readFileSync(new URL('cli/package.json', root), 'utf8')).name || (/^[a-z][a-z-]*$/.test(item.owner) && existsSync(new URL(plugin, root))), item.id);
  }
});
