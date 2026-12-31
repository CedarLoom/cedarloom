// Each subcommand against the plugin's guard: which ones record a decision of the owner or change the owner's settings, and so are
// refused to a session. A new subcommand fails the first test until it stands in one of the two lists.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { decideHook, guardCommand } from '../../packages/guard/test/guard-helper.mts';
import { usageText } from '../src/commands.mts';
import { testFolder } from '../../packages/shared/test/temp.mts';

const WATCHER = fileURLToPath(new URL('../../packages/watcher/src/cedarloom.mts', import.meta.url));

// The owner's: a call of each, and what the guard refuses it as.
const OWNER: Record<string, [call: string, refusal: RegExp]> = {
  merge: ['merge', /refused cedarloom merge/],
  'merge on': ['merge on o/r', /refused a change of the owner's settings/],
  'config migrate': ['config migrate', /refused a change of the owner's settings/],
  'gate approve': ['gate approve o/r#1', /refused cedarloom merge or a cedarloom gate decision/],
  'gate reject': ['gate reject o/r#1 --reason no', /refused cedarloom merge or a cedarloom gate decision/],
  ready: ['ready o/r#1', /refused an addition of the ready label/],
  'queue add': ['queue add o/r#1', /refused an addition of the ready label/],
  cap: ['cap o/r#1 x2', /refused a change of the owner's settings/],
  mode: ['mode o/r build', /refused a change of the owner's settings/],
  'watch add': ['watch add o/r', /refused a change of the owner's settings/],
  'watch remove': ['watch remove o/r', /refused a change of the owner's settings/],
  'watch restore': ['watch restore o/r', /refused a change of the owner's settings/],
  'chat connect telegram': ['chat connect telegram --token-file /t', /refused a change of the owner's settings/],
  'chat connect discord': ['chat connect discord --token-file /t', /refused a change of the owner's settings/],
  'chat disconnect discord': ['chat disconnect discord', /refused a change of the owner's settings/],
  'chat connect slack': ['chat connect slack --token-file /t', /refused a change of the owner's settings/],
  'chat disconnect slack': ['chat disconnect slack', /refused a change of the owner's settings/],
  'chat disconnect telegram': ['chat disconnect telegram', /refused a change of the owner's settings/],
  'hooks add': ['hooks add ci --repo o/r --standard --secret-file /s --title t', /refused a change of the owner's settings/],
  'hooks remove': ['hooks remove ci', /refused a change of the owner's settings/],
  'config set': ['config set autonomy.level full', /refused a change of the owner's settings/],
  'config import': ['config import part.json', /refused a change of the owner's settings/],
  'model set': ['model set o/r#1 model:frontier', /refused cedarloom model/],
  tell: ['tell o/r#1 note', /refused cedarloom tell/],
  retry: ['retry o/r#1', /refused cedarloom retry/],
  try: ['try o/r#1', /refused cedarloom try/],
  uninstall: ['uninstall', /\[guard-switch\]$/],
  'model clear': ['model clear o/r#1', /refused cedarloom model/],
  'ext approve': ['ext approve x', /refused cedarloom ext approve/],
  'ext grant': ['ext grant x go', /refused cedarloom ext approve/],
  'ext run': ['ext run x go --confirm', /refused cedarloom ext approve/],
  'ext set': ['ext set x key 1', /refused a change of the owner's settings/],
  'flow save': ['flow save a.json --expect none --scope user', /refused a change of the owner's settings/],
  'scorer new': ['scorer new x --command', /refused a change of the owner's settings/],
  'scorer copy': ['scorer copy x', /refused a change of the owner's settings/],
  'scorer edit': ['scorer edit x --rubric y', /refused a change of the owner's settings/],
  'scorer reset': ['scorer reset x', /refused a change of the owner's settings/],
  'flow delete': ['flow delete a --expect x --scope user', /refused a change of the owner's settings/],
  'triggers enable': ['triggers enable x', /refused a change of a user or local config setting/],
  'triggers disable': ['triggers disable x', /refused a change of a user or local config setting/],
  'triggers remove': ['triggers remove x', /refused a change of a user or local config setting/],
  'sign-in': ['sign-in claude --confirm', /\[agent-sign-in\]$/],
  'backlog apply': ['backlog apply --plan missing.json --apply', /refused cedarloom backlog apply of a plan the guard cannot read/],
};
// A session's: they read, narrow what CedarLoom does, run or order work the owner already let start, or write what a session may
// write by other means. The away skill runs answer and attention with the owner's reply, the setup skill setup --plan.
const SESSION = [
  'start', 'stop', 'restart', 'status', 'statusline', 'logs', 'list', 'resources', 'take', 'handback', 'cancel', 'poll', 'clean', 'hold', 'release', 'answer', 'ready-check',
  'issue new', 'issue view', 'issue edit', 'issue split', 'issue block', 'claim', 'claim release', 'watch list', 'watch plan', 'hooks list', 'hooks test', 'project', 'merge off', 'update',
  'config show', 'config export', 'config compare', 'config schema', 'capabilities', 'setup', 'lint', 'doctor', 'accounts', 'usage', 'health', 'mishaps', 'todo', 'report', 'tasks', 'task', 'pr', 'inventory', 'inventory diff', 'export',
  'choices', 'history', 'measures', 'scores', 'score', 'scorer list', 'scorer check', 'scorer try', 'triage', 'tickets', 'improvements', 'kaizen auto', 'kaizen improve', 'overview', 'batch', 'batch start', 'batch drop', 'queue',
  'queue move', 'queue remove', 'model', 'model choices', 'attention list', 'attention seen', 'attention resolve', 'attention restore', 'bench init', 'bench run',
  'bench add', 'bench remove', 'bench list', 'bench suggest', 'bench rescore', 'bench runs', 'bench show', 'bench export', 'bench compare', 'bench diff', 'bench stop', 'bench screen', 'bench clean', 'bench report', 'bench promote', 'bench today', 'bench use', 'ext add', 'ext list',
  'ext update', 'ext revoke', 'ext view', 'ext remove', 'backlog fetch', 'backlog propose', 'proposals list', 'proposals file', 'proposals dismiss',
  'proposals restore', 'flow list', 'flow catalog', 'flow show', 'flow validate', 'flow resolve', 'flow preview', 'triggers list', 'triggers events',
  'triggers preview', 'triggers test', 'triggers run', 'notify test', 'guard list', 'guard test', 'guard lock', 'run show', 'run list', 'run artifact', 'run log',
];
// The watcher script's own, beside the commands above that the cedarloom command passes on to it.
const SCRIPT = ['actions', 'clones', 'end', 'memory', 'pages', 'sensitive'];

// The subcommands a usage text names: the words before the first argument, option or description, each a|b spelled out.
const named = (row: string) => (row.replace(/ \| /g, '|').split(/ {2}| ?[<[(]| --?[a-z]/)[0] ?? '').split(' ').filter(Boolean)
  .reduce((names: string[], word: string) => names.flatMap((name: string) => word.split('|').map((w: string) => (name ? `${name} ${w}` : w))), ['']).filter(Boolean);

test('cli: each subcommand is listed here as the owner\'s, which the guard refuses to a session, or as a session\'s', async () => {
  const commands = new Set((await usageText()).split('\n').slice(1).filter((row) => /^ {2}[a-z]/.test(row)).flatMap((row) => named(row.trim())));
  const listed = [...Object.keys(OWNER), ...SESSION];
  assert.deepEqual({ unlisted: [...commands].filter((name) => !listed.includes(name)), gone: listed.filter((name) => !commands.has(name)) }, { unlisted: [], gone: [] });
  for (const [call, refusal] of Object.values(OWNER)) assert.match(await guardCommand(`cedarloom ${call}`) ?? '', refusal, call);
  for (const call of SESSION) assert.equal(await guardCommand(`cedarloom ${call}`), null, call);
});

test('cli: a session plans a setup, and the owner applies it', async () => {
  for (const call of ['setup --yes', 'setup /r --agents claude --yes', 'setup --apply /tmp/plan.json', 'setup "$MORE"', 'setup --plan "$@"', 'setup {--yes,--agents} claude']) assert.match(await guardCommand(`cedarloom ${call}`) ?? '', /refused a change of the owner's settings/, call);
  for (const command of ['cedarloom setup --plan $F', 'npx @cedarloom/cli setup --plan $(cat f)', 'echo --yes | xargs cedarloom setup']) assert.match(await guardCommand(command) ?? '', /refused/, command);
  // Under another config folder the CLI cannot tell the user config from a repository's file.
  assert.match(await guardCommand('XDG_CONFIG_HOME=/tmp/x cedarloom config set --scope project stacks true') ?? '', /refused a change of the owner's settings/);
  assert.equal(await guardCommand('cedarloom config set --scope project stacks true'), null);
  for (const plan of ['"$(mktemp -d)/plan.json"', '"${TMPDIR}/plan.json"', '/tmp/plan.json']) assert.equal(await guardCommand(`cedarloom setup --agents claude --plan ${plan} < /dev/null`), null, plan);
});

test('cli: each subcommand of the watcher script is listed here too', async () => {
  const { stderr } = spawnSync(process.execPath, [WATCHER, 'no-such-command'], { encoding: 'utf8' });
  const usage = /^usage: cedarloom\.mts (.*)$/m.exec(stderr)?.[1] ?? '';
  // Between two commands stands " | "; within the arguments of one, | has no blanks or stands before an option.
  const first = new Set([...usage.matchAll(/(?:^| \| )([a-z][a-z-]*)/g)].map((m) => m[1] ?? ''));
  const known = new Set([...Object.keys(OWNER), ...SESSION].map((name) => name.split(' ')[0]));
  assert.deepEqual([...first].filter((name) => !known.has(name)).toSorted((a, b) => a.localeCompare(b)), SCRIPT);
  for (const call of ['gate approve o/r#1', 'gate reject o/r#1']) assert.match(await guardCommand(`node ${WATCHER} ${call}`) ?? '', /refused cedarloom merge or a cedarloom gate decision/, call);
});

test('cli: try is refused to a session also by its script, whose --json takes the answer from any program', async () => {
  for (const command of [`node ${WATCHER.replace(/cedarloom\.mts$/, 'try.mts')} o/r#1 --json`, 'echo x | npx @cedarloom/cli try o/r#1 --json', 'cedarloom "$VERB" o/r#1']) assert.match(await guardCommand(command) ?? '', /refused/, command);
});

test('cli: a gate decision is refused to a session however it is run', async () => {
  for (const command of ['npx @cedarloom/cli gate approve o/r#1', "bash -c 'cedarloom gate reject o/r#1'", 'cedarloom gate "$VERB" o/r#1']) assert.match(await guardCommand(command) ?? '', /refused cedarloom merge or a cedarloom gate decision/, command);
});

test('cli: backlog apply is judged by the approved actions of its plan', async () => {
  const folder = testFolder('guard-backlog-');
  let n = 0;
  const apply = (actions: object[], more = '--apply') => {
    const file = join(folder, `plan-${n++}.json`);
    writeFileSync(file, JSON.stringify({ id: 'p', repo: 'o/r', actions }));
    return guardCommand(`cedarloom backlog apply --plan ${file} ${more}`);
  };
  for (const { action, refusal } of [
    { action: { kind: 'close', reason: 'not planned' }, refusal: /refused a removal of an issue/ },
    { action: { kind: 'close', reason: 'duplicate', duplicateOf: 2 }, refusal: /refused a removal of an issue/ },
    { action: { kind: 'edit', body: 'x' }, refusal: /refused an issue body edit/ },
    { action: { kind: 'labels', add: ['cl:removal-ok'] }, refusal: /refused a change that sets an owner's label/ },
    { action: { kind: 'labels', remove: ['cl:risk:critical'] }, refusal: /refused a change that sets an owner's label/ },
    { action: { kind: 'labels', add: ['cl:ready-for-agent'] }, refusal: /refused an addition of the ready label/ },
  ]) {
    assert.match(await apply([{ id: 'a', issue: 1, approved: true, ...action }]) ?? '', refusal, JSON.stringify(action));
    assert.equal(await apply([{ id: 'a', issue: 1, ...action }]), null, 'not approved');
    assert.equal(await apply([{ id: 'a', issue: 1, approved: true, ...action }], ''), null, 'a preview');
  }
  assert.equal(await apply([{ id: 'a', issue: 1, approved: true, kind: 'close', reason: 'completed' }, { id: 'b', issue: 1, approved: true, kind: 'comment', body: 'x' }, { id: 'c', issue: 1, approved: true, kind: 'labels', add: ['bug'] }]), null);
});

test('cli: backlog apply is refused where the plan the guard reads may not be the plan applied', async () => {
  const folder = testFolder('guard-backlog-');
  const plan = join(folder, 'plan.json');
  writeFileSync(plan, JSON.stringify({ id: 'p', repo: 'o/r', actions: [{ id: 'a', issue: 1, approved: true, kind: 'comment', body: 'x' }] }));
  const local = relative(process.cwd(), plan);
  for (const command of [
    `cp other.json ${plan} && cedarloom backlog apply --plan ${plan} --apply`,
    `echo '{}' > ${plan}; cedarloom backlog apply --plan ${plan} --apply`,
    `cd sub && cedarloom backlog apply --plan ${local} --apply`,
    `env -C sub cedarloom backlog apply --plan ${local} --apply`,
    'cedarloom backlog $SUB',
    'cedarloom backlog "$SUB" --plan p.json',
    'cedarloom backlog apply --plan $P',
    'cedarloom backlog apply --plan=$P',
    `cedarloom backlog apply --plan {${plan},--apply}`,
    `tee ${plan} cedarloom backlog apply --plan ${plan} --apply; cedarloom backlog apply --plan ${plan} --apply`,
    `node write.mjs cedarloom backlog apply --plan ${plan} --apply`,
  ]) assert.match(await guardCommand(command) ?? '', /refused cedarloom backlog apply of a plan the guard cannot read/, command);
  for (const command of [
    `cedarloom backlog apply --plan ${local} --apply`,
    `cat ${plan} && cedarloom backlog apply --plan ${plan} --apply 2>&1`,
    `npx -y @cedarloom/cli backlog apply --plan ${plan} --apply`,
    `pnpm dlx @cedarloom/cli backlog apply --plan ${plan} --apply`,
    `node ${WATCHER} backlog apply --plan ${plan} --apply`,
    'cedarloom backlog apply --plan ~/plan.json',
    `cp other.json ${plan} && cedarloom backlog apply --plan ${plan}`,
    'cedarloom backlog apply --plan "$P"',
  ]) assert.equal(await guardCommand(command), null, command);
  // The shell gives ~ as the home folder, whatever a folder named ~ holds here.
  mkdirSync(join(folder, '~'));
  writeFileSync(join(folder, '~', 'plan.json'), JSON.stringify({ id: 'p', repo: 'o/r', actions: [] }));
  assert.match(await decideHook(JSON.stringify({ tool_name: 'Bash', cwd: folder, tool_input: { command: 'cedarloom backlog apply --plan ~/plan.json --apply' } })) ?? '', /refused cedarloom backlog apply of a plan the guard cannot read/);
});
