// The examples each rule of the guard carries: the guard refuses the refused ones by that rule and lets the others pass.
// A rule that does not hold hides no other: its example passes, and the next rule the call or the line breaks still refuses it.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { holding } from '@cedarloom/config/guard-names';
import type { RuleExample, RuleId } from '@cedarloom/config/guard-rules';
import { ruleRows } from '../src/rules.mts';
import { decideHook } from './guard-helper.mts';

// A home where what the examples need holds: a repository, the extension acme, o/r watched and a gh that shows no issue.
function machine() {
  const home = mkdtempSync(join(tmpdir(), 'guard-examples-')), cwd = join(home, 'work'), bin = join(home, 'bin');
  const acme = join(home, '.local', 'state', 'cedarloom', 'extensions', 'acme', 'bin'), config = join(home, '.config', 'cedarloom');
  for (const folder of [acme, config, bin, join(cwd, '.claude')]) mkdirSync(folder, { recursive: true });
  const git = (...args: string[]) => assert.equal(spawnSync('git', ['-C', cwd, ...args]).status, 0, args.join(' '));
  git('init', '-q', '-b', 'main');
  git('remote', 'add', 'origin', join(home, 'none.git'));
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'init');
  writeFileSync(join(acme, 'sync.mjs'), '');
  writeFileSync(join(config, 'cedarloom.json'), JSON.stringify({ watch: { repos: { 'o/r': {} } } }));
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const env = { HOME: home, XDG_CONFIG_HOME: undefined, XDG_STATE_HOME: undefined, CEDARLOOM_STATE_DIR: undefined, CEDARLOOM_WORKER: undefined, PATH: `${bin}${delimiter}${process.env['PATH']}` };
  return (example: RuleExample) => {
    const call = typeof example === 'string' ? { tool_name: 'Bash', tool_input: { command: example } } : { tool_name: 'Write', tool_input: { file_path: example.path, content: example.text } };
    return decideHook(JSON.stringify({ hook_event_name: 'PreToolUse', cwd, ...call }), { env, cwd });
  };
}

test('guard: each rule refuses its refused examples by its id and lets its passing ones pass', async () => {
  const ask = machine(), wrong: string[] = [], none: string[] = [];
  for (const { id, examples: { refused, passes } } of await ruleRows()) {
    if (!refused.length) none.push(id);
    assert.ok(passes.length, id);
    for (const [list, right] of [[refused, (said: string | null) => said?.endsWith(` [${id}]`)], [passes, (said: string | null) => said === null]] as const)
      for (const example of list) { const said = await ask(example); if (!right(said)) wrong.push(`${id}: ${JSON.stringify(example)}: ${said ?? 'passes'}`); }
  }
  assert.deepEqual(wrong, []);
  // Nothing a call says makes the guard fail.
  assert.deepEqual(none, ['guard-error']);
});

// The rules whose refused example breaks others too, in the order they refuse it.
const OTHERS: Partial<Record<RuleId, RuleId[]>> = { 'guard-files': ['owner-files'], 'guard-settings': ['cedarloom-owner-settings', 'cedarloom-config-edit'], 'cedarloom-ext-run': ['owner-files'], 'git-alias-unread': ['shell-unread'] };
test('guard: without a rule its refused examples pass, or a second rule refuses them, and so does the rest of the line', async () => {
  const ask = machine(), wrong: string[] = [];
  try {
    for (const { id, examples: { refused } } of await ruleRows()) {
      // The command was not read at all: no rule is left to judge it.
      if (id === 'shell-budget') continue;
      const [rest, restId] = id === 'github-merge' ? ['git push origin --tags', 'git-tag-push'] : ['gh pr merge 5', 'github-merge'];
      const others = OTHERS[id] ?? [], off: RuleId[] = [];
      holding((rule) => !off.includes(rule));
      for (const example of refused) {
        off.length = 0;
        for (const [next, by] of [[id, others[0]], ...others.map((other, i) => [other, others[i + 1]] as const)] as const) {
          off.push(next);
          const said = await ask(example);
          if (by ? !said?.endsWith(` [${by}]`) : said !== null) wrong.push(`${JSON.stringify(example)} without ${off.join(' and ')}: ${said ?? 'passes'}`);
        }
        if (typeof example !== 'string') continue;
        const line = await ask(`${example}\n${rest}`);
        if (!line?.endsWith(` [${restId}]`)) wrong.push(`${example}, then ${rest}, without ${off.join(' and ')}: ${line ?? 'passes'}`);
      }
    }
  } finally { holding(() => true); }
  assert.deepEqual(wrong, []);
});

// One call that breaks two rules: the first names it, the second where the first does not hold, and without both it passes.
const TWICE: [RuleId, RuleId, RuleExample][] = [
  ['guard-switch', 'guard-path', { path: '.claude/settings.json', text: '{ "disableAllHooks": true, "env": { "PATH": "/tmp/bin" } }' }],
  ['git-alias-unread', 'git-tag-push', 'git -c "alias.p=$ALIAS" push origin --tags'],
  ['cedarloom-owner-label', 'cedarloom-ready', 'cedarloom issue edit o/r#5 --add-label cl:uncapped,cl:ready-for-agent'],
  ['github-merge', 'graphql-unread', 'gh api graphql -F query=@query.graphql -f query="mutation { mergePullRequest(input: {pullRequestId: 5}) { clientMutationId } }"'],
  ['github-owner-label', 'github-ready', 'gh issue edit 5 -R o/r --add-label cl:uncapped,cl:ready-for-agent'],
  ['shell-unread', 'api-path-unread', 'curl -K c.txt -X POST "https://api.github.com/repos/o/r/$ROUTE"'],
  ['gitlab-merge', 'gitlab-owner-label', String.raw`glab mr create --title x --description $'/merge\n/label ~cl:uncapped'`],
  ['gitlab-owner-label', 'gitlab-body', 'glab issue update 3 --label cl:uncapped --description "New text"'],
  ['gitea-owner-label', 'gitea-body', 'tea issues edit 3 --add-labels cl:uncapped --description "New text"'],
  ['azure-owner-label', 'azure-body', 'az boards work-item update --id 3 --description "New text" --fields "System.Tags=cl:uncapped"'],
  ['jira-owner-label', 'jira-body', 'acli jira workitem edit --key KEY-1 --labels bug --description "New text"'],
  ['linear-owner-label', 'linear-removal', `http POST https://api.linear.app/graphql query='mutation { issueDelete(id: "A-1") { success } issueAddLabel(id: "A-1", labelId: "l") { success } }'`],
];
test('guard: a call that breaks two rules is refused by the second where the first does not hold', async () => {
  const ask = machine(), wrong: string[] = [];
  try {
    for (const [first, second, call] of TWICE) for (const [off, by] of [[[], first], [[first], second], [[first, second], null]] as [RuleId[], RuleId | null][]) {
      holding((rule) => !off.includes(rule));
      const said = await ask(call);
      if (by ? !said?.endsWith(` [${by}]`) : said !== null) wrong.push(`${JSON.stringify(call)} without ${off.join(' and ') || 'none'}: ${said ?? 'passes'}`);
    }
  } finally { holding(() => true); }
  assert.deepEqual(wrong, []);
});
