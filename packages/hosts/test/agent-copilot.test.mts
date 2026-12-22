import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { copilot } from '../src/agent/copilot.mts';

const folder = (...files: string[]) => {
  const root = mkdtempSync(join(tmpdir(), 'agent-copilot-'));
  for (const file of files) { mkdirSync(join(root, file, '..'), { recursive: true }); writeFileSync(join(root, file), '{}'); }
  return root;
};
// A commit as git ls-tree -z lists it: each tree by its name, its entries as [type, object, name].
const commit = (trees: Record<string, [string, string, string][]>) => ({ commit: 'root', lsTree: (tree: string) => (trees[tree] ?? []).map(([type, object, name]) => `100644 ${type} ${object}\t${name}\0`).join('') });

test('copilot worker: no start where the branch or the main checkout holds hooks or settings Copilot reads', () => {
  const clean = folder('.github/workflows/ci.yml', '.claude/skills/a/SKILL.md');
  copilot.refuseBranchHooks(clean, clean);
  copilot.refuseBranchHooks(commit({ root: [['tree', 'g', '.github'], ['tree', 'c', '.claude']], g: [['tree', 'w', 'workflows']], c: [['tree', 's', 'skills']] }), clean);
  for (const file of ['.github/hooks/a.json', '.github/copilot/settings.json', '.claude/settings.json', '.claude/settings.local.json']) {
    assert.throws(() => copilot.refuseBranchHooks(folder(file), clean), /^Error: the branch has/, file);
    assert.throws(() => copilot.refuseBranchHooks(clean, folder(file)), /^Error: the main checkout has/, file);
  }
  const linked = folder();
  symlinkSync(folder('hooks/a.json'), join(linked, '.github'));
  assert.throws(() => copilot.refuseBranchHooks(linked, clean), /the branch has/);
  // macOS checks the folder out under either case.
  assert.throws(() => copilot.refuseBranchHooks(commit({ root: [['tree', 'g', '.GitHub']], g: [['tree', 'h', 'Hooks']] }), clean), /the branch has/);
  assert.throws(() => copilot.refuseBranchHooks(commit({ root: [['blob', 'g', '.github']] }), clean), /the branch has/);
});

test('copilot worker: only the run\'s own usage-limit error counts as its limit', () => {
  const lines = (...events: object[]) => events.map((e) => JSON.stringify(e)).join('\n');
  assert.deepEqual(copilot.limitOf(lines({ type: 'session.error', data: { errorType: 'quota', message: 'x' } })), { resetsAt: null });
  assert.equal(copilot.limitOf(lines({ type: 'session.error', data: { errorType: 'authentication' } })), null);
  assert.equal(copilot.limitOf(lines({ type: 'session.error', agentId: 'a', data: { errorType: 'quota' } })), null);
  assert.equal(copilot.limitOf(lines({ type: 'assistant.message', data: { errorType: 'quota' } })), null);
});
