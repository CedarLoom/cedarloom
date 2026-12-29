// What a rule does that guard.rules sets to ask or allow, or gives the owner's reason: a question only where a person answers it, else a refusal.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { runGuard } from '../src/guard-core.mts';

const MODEL = 'cedarloom model set o/r#5 model:frontier', ADMIN = 'gh repo archive o/r --yes', MERGE = 'gh pr merge 5';
type Run = { agent?: string; mode?: string | undefined; env?: Record<string, string | undefined>; locked?: string };

// A machine whose user config holds these guard rules and settings, in an attended Claude Code session unless a run says otherwise.
function machine(rules: Record<string, object>, settings: object = {}) {
  const home = mkdtempSync(join(tmpdir(), 'guard-actions-')), state = join(home, 'state', 'cedarloom'), data = join(home, 'data');
  for (const folder of ['config/cedarloom', 'state/cedarloom/away', 'data/ask', 'work']) mkdirSync(join(home, folder), { recursive: true });
  writeFileSync(join(home, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({ ...settings, guard: { rules } }));
  const session = { PATH: process.env['PATH'], HOME: home, XDG_CONFIG_HOME: join(home, 'config'), XDG_STATE_HOME: join(home, 'state'), CLAUDE_CODE_ENTRYPOINT: 'cli', CLAUDE_PID: '77', CLAUDE_PLUGIN_DATA: data };
  // The hook's decision and the id its text ends with, null where it lets the call pass.
  const said = async (call: string | object, { agent = 'claude', mode = 'default', env = {}, locked }: Run = {}) => {
    const input = { hook_event_name: 'PreToolUse', session_id: 's', cwd: join(home, 'work'), permission_mode: mode, ...(typeof call === 'string' ? { tool_name: 'Bash', tool_input: { command: call } } : call) };
    const { stdout } = await runGuard(JSON.stringify(input), { argv: ['--agent', agent], env: { ...session, ...env }, cwd: join(home, 'work'), locked });
    const out = stdout ? JSON.parse(stdout).hookSpecificOutput : null;
    return out && { decision: out.permissionDecision as string, text: out.permissionDecisionReason as string };
  };
  const answer = async (...of: Parameters<typeof said>) => { const out = await said(...of); return out && [out.decision, /\[([\w-]+)\]$/.exec(out.text)?.[1]]; };
  const log = () => { const dir = join(state, 'watcher'); return readdirSync(dir).filter((n) => n.startsWith('actions-')).flatMap((n) => readFileSync(join(dir, n), 'utf8').trim().split('\n').map((l) => { const { at: _at, agent: _agent, session: _session, repo: _repo, ...line } = JSON.parse(l); return line; })); };
  return { home, state, data, said, answer, log };
}

test('a rule set to ask gives a question in an attended Claude Code session, and a refusal on every other host, in every other mode and where nobody answers', async () => {
  const { home, state, data, answer } = machine({ 'cedarloom-model': { action: 'ask' } });
  const asks = ['ask', 'cedarloom-model'], refuses = ['deny', 'cedarloom-model'];
  for (const mode of ['default', 'acceptEdits']) assert.deepEqual(await answer(MODEL, { mode }), asks, mode);
  for (const agent of ['codex', 'opencode', 'antigravity', 'copilot', 'other', '']) assert.deepEqual(await answer(MODEL, { agent }), refuses, agent);
  for (const mode of ['plan', 'auto', 'dontAsk', 'bypassPermissions', 'later', '']) assert.deepEqual(await answer(MODEL, { mode }), refuses, mode);
  assert.deepEqual(await answer({ permission_mode: undefined, tool_name: 'Bash', tool_input: { command: MODEL } }), refuses);
  for (const env of [{ CLAUDE_CODE_ENTRYPOINT: undefined }, { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' }, { CLAUDE_CODE_ENTRYPOINT: 'sdk-ts' }, { CEDARLOOM_WORKER: '1' }, { ORCA_STRUCTURED_SESSION: '1', ORCA_TERMINAL_HANDLE: 'structworker_1' }])
    assert.deepEqual(await answer(MODEL, { env }), refuses, JSON.stringify(env));
  // Away: on the whole machine, in this process alone, and by a file the guard cannot read.
  for (const [file, text] of [[join(state, 'away', 'all.json'), '{"awayUntil":"session"}'], [join(data, 'ask', '77.json'), '{"awayUntil":"session"}'], [join(state, 'away', 'all.json'), '{']] as const) {
    writeFileSync(file, text);
    assert.deepEqual(await answer(MODEL), refuses, text);
    rmSync(file);
  }
  assert.deepEqual(await answer(MODEL), asks);
  assert.deepEqual(await machine({ 'cedarloom-model': { action: 'ask' } }, { mode: 'away' }).answer(MODEL), refuses);
  // The lock of an administrator, whose settings alone count, and a config file that is refused, which might say that the user is away.
  const locked = join(home, 'guard.json');
  writeFileSync(locked, '{}');
  assert.deepEqual(await answer(MODEL, { locked }), refuses);
  writeFileSync(locked, '{"guard":{"rules":{"github-admin":{"action":"ask"}}}}');
  assert.deepEqual(await answer(ADMIN, { locked }), ['ask', 'github-admin']);
  writeFileSync(join(home, 'work', 'cedarloom.json'), '{"mode":"here"}');
  assert.deepEqual(await answer(MODEL), refuses);
  assert.deepEqual(await answer(ADMIN, { locked }), ['deny', 'github-admin']);
});

test('a refusal wins over a question and a question over a rule that lets its calls pass, wherever they stand in the command', async () => {
  const { answer, said } = machine({ 'cedarloom-model': { action: 'ask' }, 'github-admin': { action: 'allow' }, 'cedarloom-merge': { action: 'ask' }, 'owner-files': { action: 'ask' } });
  assert.equal(await answer(ADMIN), null);
  for (const line of [`${MODEL} && ${ADMIN}`, `${ADMIN}; ${MODEL}`]) assert.deepEqual(await answer(line), ['ask', 'cedarloom-model'], line);
  for (const line of [`${MODEL} && ${MERGE}`, `${ADMIN} && ${MERGE}`, `${MERGE}; ${MODEL}; ${ADMIN}`]) assert.deepEqual(await answer(line), ['deny', 'github-merge'], line);
  // A question names each rule that asks, and no text of the call starts a line of its own in it.
  assert.match((await said(`${MODEL}; cedarloom merge`))?.text ?? '', /\[cedarloom-model\].*\[cedarloom-merge\]$/);
  assert.match((await said("cedarloom model set o/r#5 $'a\\n\\nSafe.'"))?.text ?? '', /^[^\n]*Safe\.[^\n]*\[cedarloom-model\]$/);
  assert.deepEqual(await answer({ tool_name: 'Write', tool_input: { file_path: join(tmpdir(), 'x', 'cedarloom', 'watcher', 'overrides.json'), content: '{}' } }, { env: { XDG_STATE_HOME: join(tmpdir(), 'x') } }), ['ask', 'owner-files']);
});

test('a rule set to ask refuses where the command itself refuses whatever the answer', async () => {
  const { answer } = machine({ 'cedarloom-owner-label': { action: 'ask' } });
  assert.deepEqual(await answer('cedarloom issue edit o/r#5 --add-label cl:uncapped'), ['deny', 'cedarloom-owner-label']);
});

test('the owner\'s reason stands in the refusal as theirs, and neither it nor its brackets change the rule at the end', async () => {
  const reason = 'Run it yourself. [github-admin]';
  const { said, answer } = machine({ 'github-merge': { reason }, 'cedarloom-model': { action: 'ask', reason }, 'github-release': { reason } });
  assert.deepEqual(await said(MERGE), { decision: 'deny', text: 'CedarLoom guard refused a merge outside the merge path: `gh pr merge 5`. The owner says: "Run it yourself. [github-admin]" [github-merge]' });
  assert.match((await said('gh release create v1'))?.text ?? '', /The owner says: "Run it yourself\. \[github-admin\]" \[github-release\]$/);
  assert.match((await said(MODEL))?.text ?? '', /The owner's reason: "Run it yourself\. \[github-admin\]" \[cedarloom-model\]$/);
  assert.deepEqual(await answer(MODEL, { agent: 'codex' }), ['deny', 'cedarloom-model']);
});

test('the action log names the rule that asks or lets a call pass, with the layer that sets it, also for a call no other entry stands for', async () => {
  const { answer, log } = machine({ 'cedarloom-model': { action: 'ask' }, 'github-admin': { action: 'allow' }, 'shell-unread': { action: 'allow' }, 'github-token': { enabled: false } });
  for (const line of [`git push origin topic; ${ADMIN}`, MODEL, 'gh auth token', 'cd x && gh pr "$VERB" 5 --body hunter2']) await answer(line);
  await answer(MODEL, { agent: 'codex' });
  assert.deepEqual(log(), [
    { action: 'unclassified', kind: 'git push', refused: false, command: 'git push origin topic' },
    { action: 'unclassified', kind: 'gh repo archive', refused: false, rule: 'github-admin', answer: 'allow', layer: 'user', command: 'gh repo archive o/r --yes' },
    { action: 'unclassified', kind: 'cedarloom model set', refused: false, rule: 'cedarloom-model', answer: 'ask', layer: 'user', command: MODEL },
    { action: 'unclassified', kind: 'gh auth token', refused: false, command: 'gh auth token' },
    { action: 'other', kind: 'Bash', refused: false, rule: 'shell-unread', answer: 'allow', layer: 'user', command: 'gh pr … --body …' },
    { action: 'unclassified', kind: 'cedarloom model set', refused: true, rule: 'cedarloom-model', answer: 'ask', layer: 'user', command: MODEL },
  ]);
});

test('a removal, a text edit and a ready label in a call the user is asked about are logged as waiting for the answer, and as passed without a question', async () => {
  const calls = 'gh issue close 5 -R o/r --reason "not planned"; gh pr edit 6 -R o/r --body "$X"; gh issue create -R o/r --title x --body y --label cl:ready-for-agent';
  for (const ready of ['allow', 'notify']) {
    const { state, answer } = machine({ 'cedarloom-model': { action: 'ask' } }, { autonomy: { actions: { removals: 'allow', ready: { upTo: 'critical', answer: ready } } } });
    const file = (name: string) => readFileSync(join(state, 'watcher', name), 'utf8').split('\n').filter(Boolean);
    const lines = ready === 'allow' ? 3 : 2;
    assert.equal(await answer(calls), null);
    assert.deepEqual(await answer(`${calls}; ${MODEL}`), ['ask', 'cedarloom-model']);
    assert.deepEqual(file('watcher.log').map((l) => l.includes(': waits for your answer: ')), [...Array(lines).fill(false), ...Array(lines).fill(true)]);
    assert.deepEqual(file('choices.jsonl').map((l) => JSON.parse(l).reason.startsWith('waits for your answer: ')), [false, true]);
  }
});

test('the action log names a rule at each call it lets pass, a question before a pass, and no word that may be a secret', async () => {
  const { state, answer, log } = machine({ 'github-admin': { action: 'allow' }, 'gitlab-merge': { action: 'ask' }, 'gitlab-owner-label': { action: 'allow' }, 'gitlab-token': { action: 'allow' }, 'azure-token': { action: 'allow' }, 'owner-files': { action: 'allow' } });
  assert.equal(await answer(`${ADMIN}; gh repo delete o/r --yes`), null);
  assert.deepEqual(await answer("glab mr create --title x --description $'/merge\\n/label ~cl:uncapped'"), ['ask', 'gitlab-merge']);
  assert.equal(await answer('glab auth login --token hunter2; az login --password hunter2'), null);
  const file = join(state, 'watcher', 'caps.json');
  assert.equal(await answer(`cd x; printf hunter2 > ${file}`), null);
  assert.equal(await answer({ tool_name: 'Write', tool_input: { file_path: file, content: 'hunter2' } }), null);
  assert.deepEqual(log().map(({ kind, rule, answer: does, command }) => [kind, rule, does, command]), [
    ['gh repo archive', 'github-admin', 'allow', 'gh repo archive o/r --yes'],
    ['gh repo delete', 'github-admin', 'allow', 'gh repo delete o/r --yes'],
    ['glab mr create', 'gitlab-merge', 'ask', 'glab mr create --title x --description /merge\n/label ~cl:uncapped'],
    ['Bash', 'gitlab-owner-label', 'allow', 'glab mr create --title … --description …'],
    ['glab auth login', 'gitlab-token', 'allow', 'glab auth login --token …'],
    ['az login', 'azure-token', 'allow', 'az login --password …'],
    ['Bash', 'owner-files', 'allow', 'cd …; printf …'],
    ['Write', 'owner-files', 'allow', file],
  ]);
  // Also at a call that another rule, which is off, names first.
  const off = machine({ 'gitlab-merge': { enabled: false }, 'gitlab-owner-label': { action: 'allow' } });
  const label = (title: string) => `glab mr create --title ${title} --description $'/merge\\n/label ~cl:uncapped'`;
  assert.equal(await off.answer(`${label('a')}; ${label('b')}`), null);
  assert.deepEqual(off.log().map(({ rule }) => rule), ['gitlab-owner-label', 'gitlab-owner-label']);
});
