// The guard's rules by id: the one each provider's refusal names, and what guard test answers without running the call it is asked about.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { guardCommand } from './guard-helper.mts';

const SCRIPT = fileURLToPath(new URL('../src/rules.mts', import.meta.url));

test('guard: a refusal ends with the id of its rule, for each provider', async () => {
  for (const [command, id] of [
    ['gh api graphql -F query=@q.graphql', 'graphql-unread'],
    ['git push origin --tags', 'git-tag-push'],
    ['cedarloom ext approve x', 'cedarloom-ext-approve'],
    ['sudo rm -rf /etc/cedarloom', 'guard-files'],
    ['sudo cp x.toml /etc/codex/requirements.toml', 'guard-files'],
    ['gh api -X PATCH repos/o/r/code-scanning/default-setup -f state=not-configured', 'github-admin'],
    // A key the shell fills in may be one of the guard's own; one below another setting is none.
    ['cedarloom config set guard.rules.github-merge.enabled false', 'guard-settings'],
    ['cedarloom config set "$KEY" false', 'guard-settings'],
    ['cedarloom config set "features.$F" false', 'guard-settings'],
    ['cedarloom config set "repos.$R.features.guard" false', 'guard-settings'],
    ['cedarloom config "$VERB" features.guard false', 'guard-settings'],
    ['cedarloom config set --scope "$SCOPE" features.guard false', 'guard-settings'],
    ['cedarloom config set "labels.$L" x', 'cedarloom-owner-settings'],
    ['gh release create v1', 'github-release'],
    ['glab mr merge 5', 'gitlab-merge'],
    ['tea pulls merge 5', 'gitea-merge'],
    ['az repos pr update --id 5 --status completed', 'azure-merge'],
    ['acli jira workitem edit --key KEY-1 --labels bug', 'jira-owner-label'],
    ['curl -X POST https://api.linear.app/graphql -d \'{"query":"mutation { issueDelete(id: \\"x\\") { success } }"}\'', 'linear-removal'],
  ] as const) {
    const refusal = await guardCommand(command);
    assert.ok(refusal?.endsWith(` [${id}]`), `${command}: ${refusal}`);
  }
});

// A home with a user config, and a gh that leaves a mark when it runs.
function sandbox(config: object = {}) {
  const home = mkdtempSync(join(tmpdir(), 'guard-rules-')), bin = join(home, 'bin'), mark = join(home, 'ran');
  for (const folder of [bin, join(home, 'config', 'cedarloom'), join(home, 'state'), join(home, 'work')]) mkdirSync(folder, { recursive: true });
  assert.equal(spawnSync('git', ['init', '-q', join(home, 'work')]).status, 0);
  writeFileSync(join(home, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify(config));
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\ntouch '${mark}'\n`, { mode: 0o755 });
  const env = { ...process.env, HOME: home, XDG_CONFIG_HOME: join(home, 'config'), XDG_STATE_HOME: join(home, 'state'), CEDARLOOM_STATE_DIR: join(home, 'state', 'cedarloom'), PATH: `${bin}${delimiter}${process.env['PATH']}` };
  const said = (args: string[], input = ''): string => {
    const run = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: join(home, 'work'), env, encoding: 'utf8', input });
    assert.equal(run.status, 0, run.stderr);
    return run.stdout;
  };
  const ran = (args: string[], input = '') => JSON.parse(said([...args, '--json'], input));
  const rules = (...args: string[]) => ran(args);
  return { home, mark, said, ran, rules, asked: (...args: string[]) => { const { outcome, otherwise, rule } = rules('test', ...args); return [outcome, otherwise, rule]; } };
}

test('guard test: a call is answered by its rule, and neither it nor gh runs and no state is written', () => {
  const { home, mark, rules, asked } = sandbox();
  // The only remote, so the pushes below go to the repository's own place.
  assert.equal(spawnSync('git', ['-C', join(home, 'work'), 'remote', 'add', 'origin', 'https://example.invalid/o/r.git']).status, 0);
  assert.deepEqual(asked('echo x > left.txt && ls'), ['passes', null, null]);
  assert.deepEqual(asked('gh release create v1'), ['refused', null, 'github-release']);
  assert.deepEqual(asked('gh pr edit 5 -R o/r --body x'), ['logged', null, null]);
  assert.deepEqual(asked('gh issue edit 5 -R o/r --body x'), ['depends', 'logged', 'github-body']);
  assert.deepEqual(asked('gh issue close 5 -R o/r --reason "not planned"'), ['depends', 'passes', 'github-removal']);
  assert.deepEqual(asked('git push https://example.invalid/o/r.git :v1'), ['depends', 'passes', 'git-push-unread']);
  // No answer about one part lifts the other, whose rule decides.
  for (const [command, rule] of [
    ['git push https://example.invalid/o/r.git :v1 && gh pr merge 5', 'github-merge'],
    ['gh issue edit 5 -R o/r --body x && gh issue edit 6 --body y', 'github-body'],
    ['for T in topic --tags; do git push https://example.invalid/o/r.git :v1; git push https://example.invalid/o/r.git $T; done', 'git-tag-push'],
  ] as const) assert.deepEqual(asked(command), ['refused', null, rule], command);
  assert.deepEqual(rules('test', 'gh issue edit 5 -R o/r --body x && gh issue edit 6 -R o/r --body y').asks, ['gh issue view 5 -R o/r --json labels,body', 'gh issue view 6 -R o/r --json labels,body']);
  assert.ok(!existsSync(mark));
  assert.deepEqual([...readdirSync(join(home, 'work')), ...readdirSync(join(home, 'state'))], ['.git']);
});

test('guard test -: the command comes from stdin, whatever characters it holds', () => {
  const { rule, reason } = sandbox().ran(['test', '-'], '-x "%PATH%" \'!\'\ngh pr merge 5 --body "a\\"');
  assert.equal(rule, 'github-merge');
  assert.match(reason, /`gh pr merge 5 --body/);
});

test('guard test: a listed dispatch depends on the agent, as not each hook names the folder of the call', () => {
  const { home, asked } = sandbox({ dispatchWorkflows: ['snapshots.yml'] });
  const git = (...args: string[]) => assert.equal(spawnSync('git', ['-C', join(home, 'work'), ...args]).status, 0, args.join(' '));
  git('remote', 'add', 'origin', 'https://github.com/o/r.git');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'init');
  for (const branch of ['main', 'feat']) git('update-ref', `refs/remotes/origin/${branch}`, 'HEAD');
  git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  assert.deepEqual(asked('gh workflow run snapshots.yml --ref feat'), ['depends', 'passes', 'github-dispatch']);
  assert.deepEqual(asked('gh workflow run other.yml --ref feat'), ['refused', null, 'github-dispatch']);
});

test('guard test: the ready label depends on the issue only where autonomy.actions.ready passes it for some class and its repository', () => {
  const add = 'gh issue edit 5 -R o/r --add-label cl:ready-for-agent', row = { upTo: 'medium', answer: 'allow' };
  assert.deepEqual(sandbox({ autonomy: { actions: { ready: 'ask' } } }).asked(add), ['refused', null, 'github-ready']);
  const { asked } = sandbox({ autonomy: { actions: { ready: row } } });
  assert.deepEqual(asked(add), ['depends', 'logged', 'github-ready']);
  assert.deepEqual(asked(`${add} --add-label cl:risk:critical`), ['refused', null, 'github-ready']);
  assert.deepEqual(asked(`${add} && cedarloom ready o/r#5`), ['depends', 'logged', 'github-ready']);
  assert.deepEqual(sandbox({ autonomy: { actions: { ready: { ...row, allow: [{ repo: 'a/b' }] } } } }).asked(add), ['refused', null, 'github-ready']);
});

test('guard test: a relative path depends on the agent, as a shell of Copilot CLI may start in another folder', () => {
  const { asked } = sandbox();
  assert.deepEqual(asked('touch cedarloom.json'), ['depends', 'passes', 'guard-files']);
  assert.deepEqual(asked('touch notes.md'), ['passes', null, null]);
});

test('guard test --path: a write of an owner file is refused, one of a settings file depends on its text, and another passes', () => {
  const { home, asked } = sandbox();
  assert.deepEqual(asked('--path', join(home, 'config', 'cedarloom', 'cedarloom.json')), ['refused', null, 'guard-files']);
  for (const settings of ['.claude/settings.json', join(home, '.codex', 'config.toml')]) assert.deepEqual(asked('--path', settings), ['depends', 'passes', 'guard-switch'], settings);
  assert.deepEqual(asked('--path', join(home, 'state', 'cedarloom', 'compile-cache', 'a')), ['refused', null, 'guard-files']);
  assert.deepEqual(asked('--path', 'README.md'), ['passes', null, null]);
});

test('guard list: the layer that sets an actions row decides a rule\'s action, a refused config file is named, and a rule no setting may change is locked', () => {
  const row = (rules: Record<string, unknown>[], id: string) => { const rule = rules.find((r) => r['id'] === id)!; return [rule['action'], rule['row'], rule['state'], rule['layer']]; };
  const { rules } = sandbox().rules('list');
  assert.deepEqual(row(rules, 'github-release'), ['refuse', 'release', 'on', 'default']);
  assert.deepEqual(row(rules, 'guard-files'), ['refuse', null, 'locked', 'default']);
  const allowed = sandbox({ autonomy: { actions: { release: 'allow' } } });
  assert.deepEqual(row(allowed.rules('list').rules, 'github-release'), ['allow', 'release', 'on', 'user']);
  assert.deepEqual(allowed.asked('gh release create v1'), ['passes', null, null]);
  assert.deepEqual(row(sandbox({ autonomy: { actions: { release: 'ask' } } }).rules('list').rules, 'github-release'), ['refuse', 'release', 'on', 'user']);
  const project = join(allowed.home, 'work', 'cedarloom.json');
  writeFileSync(project, JSON.stringify({ autonomy: { actions: { release: 'ask', ready: { block: [{ repo: 'o/r' }] } } } }));
  assert.deepEqual(row(allowed.rules('list').rules, 'github-release'), ['refuse', 'release', 'on', 'project']);
  assert.deepEqual(row(allowed.rules('list').rules, 'github-ready'), ['refuse', 'ready', 'on', 'default']);
  assert.deepEqual(allowed.rules('list').warnings, []);
  writeFileSync(project, JSON.stringify({ autonomy: { actions: { release: 'never' } } }));
  const broken = allowed.rules('list');
  assert.deepEqual(row(broken.rules, 'github-release'), ['refuse', 'release', 'on', 'default']);
  assert.equal(broken.warnings.length, 1);
  assert.match(broken.warnings[0], /cedarloom\.json.*autonomy\.actions\.release/);
});

test('guard list and test: a rule that is off, asks, allows or has a reason of the owner\'s shows so with its layer, for the repository asked about, and is named where it would refuse', () => {
  const off = (id: string) => ({ [id]: { enabled: false } }), shown = (rules: Record<string, unknown>[]) => rules.map((r) => [r['id'], r['action'], r['state'], r['layer']]);
  const { rules } = sandbox({ guard: { rules: { ...off('cedarloom-model'), ...off('shell-unread') } }, repos: { 'o/r': { guard: { rules: { 'cedarloom-model': { enabled: true } } } } } });
  const model = (...args: string[]) => shown(rules('list', ...args).rules).find(([id]) => id === 'cedarloom-model');
  assert.deepEqual(model(), ['cedarloom-model', 'allow', 'off', 'user']);
  assert.deepEqual(model('--repo', 'o/r'), ['cedarloom-model', 'refuse', 'on', 'local']);
  assert.deepEqual(model('--repo', 'o/other'), ['cedarloom-model', 'allow', 'off', 'user']);
  const owned = sandbox({ guard: { rules: off('cedarloom-model') }, owners: { o: { guard: { rules: { 'cedarloom-model': { enabled: true } } } } }, repos: { 'p/r': { guard: { rules: { 'cedarloom-model': { enabled: true } } } } } });
  const ofOwner = (owner: string) => shown(owned.rules('list', '--owner', owner).rules).find(([id]) => id === 'cedarloom-model');
  assert.deepEqual(ofOwner('o'), ['cedarloom-model', 'refuse', 'on', 'owner']);
  assert.deepEqual(ofOwner('p'), ['cedarloom-model', 'allow', 'off', 'user']);
  writeFileSync(join(owned.home, 'work', 'cedarloom.json'), '{"mode":1}');
  assert.deepEqual(ofOwner('o'), ['cedarloom-model', 'refuse', 'on', 'owner']);
  const asked = (command: string) => { const { outcome, rule, rules: met } = rules('test', command); return [outcome, rule, shown(met)]; };
  assert.deepEqual(asked('gh pr "$VERB" 5'), ['passes', null, [['shell-unread', 'allow', 'off', 'user']]]);
  const actions = sandbox({ guard: { rules: { 'cedarloom-model': { action: 'ask' }, 'github-admin': { action: 'allow' }, 'github-merge': { reason: 'Mine.' } } } }), listed = actions.rules('list').rules as Record<string, unknown>[];
  assert.deepEqual(shown(listed.filter((r) => r['state'] === 'changed')), [['cedarloom-model', 'ask', 'changed', 'user'], ['github-merge', 'refuse', 'changed', 'default'], ['github-admin', 'allow', 'changed', 'user']]);
  assert.equal(listed.find((r) => r['id'] === 'github-merge')?.['reason'], 'Mine.');
  // A question passes where a person answers yes, and nowhere else.
  assert.deepEqual(actions.asked('cedarloom model set o/r#5 model:frontier'), ['depends', 'passes', 'cedarloom-model']);
  assert.equal(actions.rules('test', 'cedarloom model set o/r#5 model:frontier').asks.length, 1);
  assert.deepEqual(actions.asked('cedarloom model set o/r#5 model:frontier && gh pr merge 5'), ['refused', null, 'github-merge']);
  assert.deepEqual(actions.asked('gh repo archive o/r --yes'), ['passes', null, null]);
  assert.deepEqual(asked('gh pr merge 5 && cedarloom model set o/r#5 model:frontier'), ['refused', 'github-merge', [['github-merge', 'refuse', 'on', 'default'], ['cedarloom-model', 'allow', 'off', 'user']]]);
});

test('guard list and test: an own rule stands with its layer, one of a project config as the repository\'s, and is named where a rule of the guard refuses the call too', () => {
  const own = (command: string, fields: object = {}) => ({ description: `runs of ${command}`, match: [{ command }], reason: 'Ask Ada.', examples: { refused: [command], passes: ['ls'] }, ...fields });
  const machine = sandbox({ guard: { rules: { 'custom-merge': own('gh pr merge'), 'custom-off': own('make', { enabled: false }), 'custom-ask': own('deploy', { action: 'ask' }) } } });
  writeFileSync(join(machine.home, 'work', 'cedarloom.json'), JSON.stringify({ guard: { rules: { 'custom-theirs': own('make', { match: [{ path: 'infra/**' }], examples: { refused: [{ path: 'infra/a' }], passes: ['ls'] } }) } } }));
  const shown = (rules: Record<string, unknown>[]) => rules.map((r) => [r['id'], r['provider'], r['action'], r['state'], r['layer']]);
  const listed = machine.rules('list').rules as Record<string, unknown>[];
  assert.deepEqual(shown(listed.filter(({ provider }) => provider === 'own')), [['custom-merge', 'own', 'refuse', 'on', 'user'], ['custom-off', 'own', 'allow', 'off', 'user'], ['custom-ask', 'own', 'ask', 'on', 'user'], ['custom-theirs', 'own', 'refuse', 'on', 'project']]);
  assert.deepEqual(listed.at(-1)!['examples'], { refused: [{ path: 'infra/a', text: '' }], passes: ['ls'], when: null });
  const asked = (...args: string[]) => { const { outcome, rule, rules } = machine.rules('test', ...args); return [outcome, rule, (rules as Record<string, unknown>[]).map(({ id }) => id)]; };
  assert.deepEqual(asked('gh pr merge 5'), ['refused', 'github-merge', ['github-merge', 'custom-merge']]);
  assert.deepEqual(asked('make a'), ['passes', null, ['custom-off']]);
  assert.deepEqual(asked('deploy a'), ['depends', 'custom-ask', ['custom-ask']]);
  assert.deepEqual(asked('--path', 'infra/a'), ['refused', 'custom-theirs', ['custom-theirs']]);
  assert.match(machine.said(['list']), /custom-merge +refuse \(user config\) +the owner's rule: .*\n.*\n +the owner's reason: Ask Ada\.[^]*custom-theirs +refuse \(project config\) +the repository's rule: ".*"\n.*path "infra\/\*\*"\n +the repository's reason: "Ask Ada\."/);
  assert.match(machine.said(['test', '--path', 'infra/a']), /custom-theirs: refuse, on, layer project: the repository's rule: "/);
});

test('guard list and test: of two own rules of one id the one that decides stands first and alone has the mark, and a comment in a match is no field', () => {
  const own = (action: string) => ({ description: 'runs of make', match: [{ '//': 'a note', command: 'make' }], reason: 'Ask Ada.', action, examples: { refused: ['make'], passes: ['ls'] } });
  const machine = sandbox({ guard: { rules: { 'custom-make': own('ask') } } });
  writeFileSync(join(machine.home, 'work', 'cedarloom.json'), JSON.stringify({ guard: { rules: { 'custom-make': own('refuse') } } }));
  assert.deepEqual((machine.rules('test', 'make').rules as Record<string, unknown>[]).map(({ id, origin }) => [id, origin]), [['custom-make', 'project'], ['custom-make', 'user']]);
  assert.deepEqual(machine.said(['test', 'make']).split('\n').filter((l) => /^[*-] /.test(l)).map((l) => l[0]), ['*', '-']);
  assert.match(machine.said(['list']), /matches: command make\n[^]*matches: command "make"\n/);
});
