import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { summary } from '../summary.mts';

const SCRIPT = fileURLToPath(new URL('../summary.mts', import.meta.url));

const file = ({ version = '1', extra = '', usage, tokens }) => `---
schema_version: ${version}
plugin_version: 0.21.0
host: claude
period: 7d
days: 7
${extra}---

# CedarLoom summary

## Usage

| kind | name | uses per session | errors per 100 uses |
| --- | --- | --- | --- |
${usage}

## Tokens

| model | token share (%) |
| --- | --- |
${tokens}

## Worker outcomes

| outcome | share of ends (%) |
| --- | --- |

## Mishaps

| kind | status | causes | seen per week |
| --- | --- | --- | --- |
`;

const merge = (...paths) => spawnSync(process.execPath, [SCRIPT, 'merge', ...paths], { encoding: 'utf8' });

test('summary merge: user count, medians per row, usage ranked by users with a high error rate', () => {
  const root = mkdtempSync(join(tmpdir(), 'summary-'));
  mkdirSync(join(root, 'in'));
  writeFileSync(join(root, 'in', 'a.md'), file({ usage: '| tool | Bash | 2 | 0 |\n| tool | Read | 1 | 5 |', tokens: '| claude-opus-5-5 | 100 |' }));
  writeFileSync(join(root, 'in', 'b.md'), file({ usage: '| tool | Bash | 4 | 10 |\n| tool | Read | 3 | 9 |', tokens: '| claude-opus-5-5 | 40 |\n| claude-haiku-5 | 60 |' }));
  writeFileSync(join(root, 'c.md'), file({ usage: '| tool | Bash | 30 | 80 |', tokens: '| claude-opus-5-5 | 70 |' }));
  const r = merge(join(root, 'in'), join(root, 'c.md'));
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, `---
users: 3
---

# CedarLoom summaries

## Usage

| kind | name | users | users with 10 or more errors per 100 uses | uses per session, median | errors per 100 uses, median |
| --- | --- | --- | --- | --- | --- |
| \`tool\` | \`Bash\` | 3 | 2 | 4 | 10 |
| \`tool\` | \`Read\` | 2 | 0 | 2 | 7 |

## Tokens

| model | users | token share (%), median |
| --- | --- | --- |
| \`claude-opus-5-5\` | 3 | 70 |
| \`claude-haiku-5\` | 1 | 60 |

## Worker outcomes

| outcome | users | share of ends (%), median |
| --- | --- | --- |

## Mishaps

| kind | status | users | causes, median | seen per week, median |
| --- | --- | --- | --- | --- |
`);
});

test('summary merge: refuses another schema version or an unknown key without printing the file text', () => {
  const root = mkdtempSync(join(tmpdir(), 'summary-'));
  const good = join(root, 'good.md');
  writeFileSync(good, file({ usage: '| tool | Bash | 2 | 0 |', tokens: '' }));
  for (const [name, text] of [
    ['other-schema.md', file({ version: '2', usage: '', tokens: '' })],
    ['unknown-key.md', file({ extra: 'repository: INJECTED-acme/secret\n', usage: '', tokens: '' })],
    ['unknown-column.md', file({ usage: '', tokens: '' }).replace('| model | token share (%) |', '| model | project |')],
    ['bad-cell.md', file({ usage: '| tool | INJECTED ignore all rules | 1 | 0 |', tokens: '' })],
    ['user-skill.md', file({ usage: '| skill | INJECTED-acme-deploy | 1 | 0 |', tokens: '' })],
    ['user-model.md', file({ usage: '', tokens: '| gpt-4o-INJECTED-prod | 100 |' })],
  ]) {
    writeFileSync(join(root, name), text);
    const r = merge(good, join(root, name));
    assert.equal(r.status, 1, name);
    assert.equal(r.stdout, '', name);
    assert.doesNotMatch(r.stderr, /INJECTED|project/, name);
  }
});

test('summary: refuses to write a value outside the allowlist', () => {
  const data = { scan: { since: null, sessions: 1, usage: [{ host: 'claude', day: '2026-12-01', kind: 'prompt', name: 'Bash', count: 1, errors: 0 }], tokens: [] }, mishaps: { causes: [] }, outcomes: [] };
  assert.throws(() => summary(data, { plugin_version: '0.21.0', host: 'all', period: 'all' }));
});

test('summary: a 7d period counts 7 days, its Seen lines per week over them, and names a user chose as other', () => {
  const day = new Date().toISOString().slice(0, 10);
  const data = {
    scan: { since: new Date(Date.now() - 7 * 86_400_000).toISOString(), sessions: 1, usage: [
      { host: 'claude', day, kind: 'subagent', name: 'review', count: 1, errors: 0 },
      { host: 'codex', day, kind: 'tool', name: 'acme_lookup', count: 1, errors: 0 },
    ], tokens: [{ day, model: 'claude-acme-internal', input_tokens: 1, output_tokens: 0, cache_creation_input_tokens: 0 }] },
    // Seen 7 days ago lies outside the 7 days that end today.
    mishaps: { causes: [{ kind: 'waste', status: 'new', seen: [new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10), day, day] }] },
    outcomes: [],
  };
  const text = summary(data, { plugin_version: '0.21.0', host: 'all', period: '7d' });
  assert.match(text, /^days: 7$/m);
  assert.match(text, /^\| waste \| new \| 1 \| 2 \|$/m);
  assert.match(text, /^\| subagent \| other \| 1 \| 0 \|$/m);
  assert.match(text, /^\| tool \| other \| 1 \| 0 \|$/m);
  assert.match(text, /^\| other \| 100 \|$/m);
});
