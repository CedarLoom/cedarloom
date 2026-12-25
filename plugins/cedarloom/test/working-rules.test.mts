import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { brokenConfig } from '../../../packages/shared/test/broken-config.mts';
import { copyPlugin } from '../../../packages/shared/test/bundled.mts';

const HOOK = fileURLToPath(new URL('../hooks/working-rules.mts', import.meta.url));
const ENV = process.env;
// A user config that holds features, as XDG_CONFIG_HOME for the hook.
const config = (features: object) => {
  const home = mkdtempSync(join(tmpdir(), 'working-rules-config-'));
  mkdirSync(join(home, 'cedarloom'));
  writeFileSync(join(home, 'cedarloom', 'cedarloom.json'), JSON.stringify({ features }));
  return { XDG_CONFIG_HOME: home };
};
const SESSION = { hook_event_name: 'SessionStart', source: 'startup' };
const CONFIG = fileURLToPath(new URL('../../../packages/config/src/config.mts', import.meta.url));

test('config: --roles prints the gates line of flow.gates', () => {
  const home = mkdtempSync(join(tmpdir(), 'working-rules-config-'));
  mkdirSync(join(home, 'cedarloom'));
  writeFileSync(join(home, 'cedarloom', 'cedarloom.json'), JSON.stringify({ flow: { gates: { medium: { fixRounds: 3, recheck: 'never' } } } }));
  const project = mkdtempSync(join(tmpdir(), 'working-rules-project-'));
  const r = spawnSync(process.execPath, [CONFIG, project, '--roles'], { env: { ...ENV, XDG_CONFIG_HOME: home, HOME: home }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.split('\n');
  assert.ok(lines.includes('CedarLoom gates: low review 1, fixRounds 1, recheck blocking; medium review 1, fixRounds 3, recheck never; high review 1, fixRounds 1, recheck blocking; critical review 1, fixRounds 2, recheck always, spec, securityReview.'), lines.join('\n'));
});
const run = (input: object, { env = {} }: { env?: NodeJS.ProcessEnv } = {}) => {
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(input), env: { ...ENV, ...env }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout === '' ? null : JSON.parse(r.stdout).hookSpecificOutput;
};

test('working rules hook: adds the rules at session start by default and nothing when the feature rules is off', () => {
  const out = run(SESSION);
  assert.equal(out.hookEventName, 'SessionStart');
  assert.ok(out.additionalContext.trim());
  assert.equal(run(SESSION, { env: config({ rules: false }) }), null);
});

test('working rules hook: after a compaction a watcher worker is sent back to its brief first, also with the feature rules off, and no other session is', () => {
  const project = mkdtempSync(join(tmpdir(), 'working-rules-project-'));
  const compacted = { hook_event_name: 'SessionStart', source: 'compact', cwd: project }, env = { CEDARLOOM_WORKER: '1', CLAUDE_PROJECT_DIR: project };
  const sent = (out: ReturnType<typeof run>) => out?.additionalContext.startsWith('Your context was compacted. Before anything else, read `.cedarloom/brief.md`') ?? false;
  assert.equal(sent(run(compacted, { env })), false);
  mkdirSync(join(project, '.cedarloom'));
  writeFileSync(join(project, '.cedarloom', 'brief.md'), 'the task\n');
  assert.equal(sent(run(compacted, { env })), true);
  assert.equal(sent(run(compacted, { env: { ...env, ...config({ rules: false }) } })), true);
  assert.equal(sent(run({ ...compacted, source: 'startup' }, { env })), false);
  assert.equal(sent(run(compacted, { env: { CLAUDE_PROJECT_DIR: project } })), false);
});

test('working rules hook: gives each subagent the heading and the rules 4 to 6 alone, and nothing when the feature rules is off', () => {
  const subagent = (agent_type: string) => ({ hook_event_name: 'SubagentStart', agent_id: 'agent-1', agent_type });
  for (const type of ['Explore', 'cedarloom:review']) {
    const out = run(subagent(type), { env: organization('Org rule: none.\n').env });
    assert.equal(out.hookEventName, 'SubagentStart');
    assert.deepEqual(out.additionalContext.split('\n').map((l: string) => l.slice(0, 2)), ['# ', '4.', '5.', '6.']);
  }
  assert.equal(run(subagent('Explore'), { env: config({ rules: false }) }), null);
});

test('working rules hook: a missing rules file adds nothing, warns the user and the session starts', () => {
  const root = copyPlugin(realpathSync(mkdtempSync(join(tmpdir(), 'working-rules-'))));
  rmSync(join(root, 'instructions', 'global.md'));
  const r = spawnSync(process.execPath, [join(root, 'hooks', 'working-rules.mts')], { input: JSON.stringify(SESSION), env: ENV, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const warning = `cedarloom: cannot read ${join(root, 'instructions', 'global.md')} (ENOENT), the working rules were not added`;
  assert.deepEqual(JSON.parse(r.stdout), { systemMessage: warning });
  assert.equal(r.stderr, `${warning}\n`);
});

test('working rules hook: a config that cannot be resolved still adds the rules and warns the user and the model', () => {
  const { env } = brokenConfig({ rules: false });
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(SESSION), env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.match(out.systemMessage, /^cedarloom: the working rules hook could not load its config: .*git could not read origin's URL/);
  assert.equal(r.stderr, `${out.systemMessage}\n`);
  assert.ok(out.hookSpecificOutput.additionalContext.startsWith('# Working rules\n'));
  assert.match(out.hookSpecificOutput.additionalContext, /working rules hook could not load its config/);
});

// A user config whose rules.extra names a file in its folder, with text when given, and other keys; or the config's raw text.
const organization = (text: string | undefined, other: object = {}, raw?: string) => {
  const home = mkdtempSync(join(tmpdir(), 'working-rules-org-'));
  mkdirSync(join(home, 'cedarloom', 'rules'), { recursive: true });
  const file = join(home, 'cedarloom', 'rules', 'org.md');
  if (text !== undefined) writeFileSync(file, text);
  writeFileSync(join(home, 'cedarloom', 'cedarloom.json'), raw ?? JSON.stringify({ rules: { extra: file }, ...other }));
  return { file, env: { XDG_CONFIG_HOME: home } };
};
const start = (env: NodeJS.ProcessEnv) => {
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(SESSION), env: { ...ENV, ...env }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
};

test('working rules hook: the organization rules file follows the working rules, also beside a key the loader refuses', () => {
  for (const other of [{}, { futureKey: 1 }]) {
    const out = start(organization('Org rule: send inference through gateway.example only.\n', other).env);
    assert.ok(out.hookSpecificOutput.additionalContext.startsWith('# Working rules\n'));
    assert.ok(out.hookSpecificOutput.additionalContext.includes('\n# Organization rules\n\nOrg rule: send inference through gateway.example only.\n'));
  }
});

test('working rules hook: an organization rules file that is missing or too long, or a user config naming rules that is no JSON, is not added and warns the user', () => {
  for (const [text, reason, raw] of [[undefined, 'ENOENT'], ['x'.repeat(9_000), '9000'], [undefined, '', '{ "rules": { "extra": "/x" }, }'], [undefined, '', '{"rules"'], [undefined, '', '{ "r\\u0075les": {} ']]) {
    const { file, env } = organization(text, {}, raw);
    const out = start(env);
    assert.ok(out.systemMessage.includes(raw ? join(env.XDG_CONFIG_HOME, 'cedarloom', 'cedarloom.json') : file) && out.systemMessage.includes(reason), out.systemMessage);
    assert.ok(out.hookSpecificOutput.additionalContext.startsWith('# Working rules\n'));
    assert.ok(!out.hookSpecificOutput.additionalContext.includes('# Organization rules') && !out.hookSpecificOutput.additionalContext.includes(file));
  }
});

test('working rules hook: a rules file outside the rules folder of the config folder is not added, and the warning names the folder', () => {
  const { env } = organization('In the folder.\n');
  const outside = join(env.XDG_CONFIG_HOME, 'org.md');
  writeFileSync(outside, 'Outside rule.\n');
  for (const extra of [outside, join(env.XDG_CONFIG_HOME, 'cedarloom', 'rules', '..', '..', 'org.md'), join(env.XDG_CONFIG_HOME, 'cedarloom', 'rules')]) {
    writeFileSync(join(env.XDG_CONFIG_HOME, 'cedarloom', 'cedarloom.json'), JSON.stringify({ rules: { extra } }));
    const out = start(env);
    assert.ok(out.systemMessage.includes(`rules.extra: must name a file in ${join(env.XDG_CONFIG_HOME, 'cedarloom', 'rules')}`), out.systemMessage);
    assert.ok(!out.hookSpecificOutput.additionalContext.includes('Outside rule'), extra);
  }
});

test('working rules hook: a rules file that is a link out of the rules folder is not added; a linked rules folder is read', () => {
  const { file, env } = organization(undefined);
  const elsewhere = join(env.XDG_CONFIG_HOME, 'texts');
  mkdirSync(elsewhere);
  writeFileSync(join(elsewhere, 'org.md'), 'Linked rule.\n');
  symlinkSync(join(elsewhere, 'org.md'), file);
  const out = start(env);
  assert.ok(out.systemMessage.includes(`${file}: is a link to a file outside ${join(file, '..')}`), out.systemMessage);
  assert.ok(!out.hookSpecificOutput.additionalContext.includes('Linked rule'));
  rmSync(join(file, '..'), { recursive: true });
  symlinkSync(elsewhere, join(file, '..'));
  assert.ok(start(env).hookSpecificOutput.additionalContext.includes('\n# Organization rules\n\nLinked rule.\n'));
});

// A user config whose repos section for Acme/App (matched without case) names a local rules file with text when given, and a git repository whose origin is origin.
const local = (text: string | undefined, origin: string) => {
  const home = mkdtempSync(join(tmpdir(), 'working-rules-local-'));
  mkdirSync(join(home, 'cedarloom', 'rules'), { recursive: true });
  const file = join(home, 'cedarloom', 'rules', 'app-rules.md');
  if (text !== undefined) writeFileSync(file, text);
  writeFileSync(join(home, 'cedarloom', 'cedarloom.json'), JSON.stringify({ repos: { 'Acme/App': { rules: { extra: file } } } }));
  const repo = mkdtempSync(join(tmpdir(), 'working-rules-repo-'));
  for (const args of [['init', '--quiet'], ['remote', 'add', 'origin', origin]]) assert.equal(spawnSync('git', ['-C', repo, ...args]).status, 0);
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ ...SESSION, cwd: repo }), cwd: repo, env: { ...ENV, XDG_CONFIG_HOME: home }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return { file, out: JSON.parse(r.stdout) };
};

test('working rules hook: the local rules file of a repos section follows the working rules in that repository alone', () => {
  const here = local('Local rule: run the e2e suite before a push.\n', 'https://github.com/acme/app.git').out.hookSpecificOutput.additionalContext;
  assert.ok(here.startsWith('# Working rules\n'));
  assert.ok(here.includes('\n# Local rules\n\nLocal rule: run the e2e suite before a push.\n'));
  const elsewhere = local('Local rule: run the e2e suite before a push.\n', 'https://github.com/acme/other.git').out.hookSpecificOutput.additionalContext;
  assert.ok(!elsewhere.includes('# Local rules'));
});

test('working rules hook: a missing local rules file is not added, warns the user and tells the session to stop', () => {
  const { file, out } = local(undefined, 'https://github.com/acme/app.git');
  assert.ok(out.systemMessage.includes(file) && out.systemMessage.includes('ENOENT'), out.systemMessage);
  assert.ok(!out.hookSpecificOutput.additionalContext.includes('# Local rules'));
  assert.ok(out.hookSpecificOutput.additionalContext.includes('Do no work in this session'));
});

test('workflow risk-classes script loads the canonical risk classes of the cedarloom-skills plugin', () => {
  const pkg = mkdtempSync(join(tmpdir(), 'working-rules-skills-'));
  writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: '@cedarloom/skills', version: '0.1.0' }));
  mkdirSync(join(pkg, 'skills', 'spec', 'references'), { recursive: true });
  writeFileSync(join(pkg, 'skills', 'spec', 'references', 'risk-classes.md'), [
    '# Risk classes',
    '',
    'Canonical intro from skills.',
    '',
    '## Classes',
    '',
    '- **Critical**: canonical critical rule.',
    '',
    '## Escalation rules',
    '',
    '- Unsure whether critical: classify as critical.',
    '',
    '## Care by class',
    '',
    '- Omitted from global rules.',
    '',
  ].join('\n'));
  const script = fileURLToPath(new URL('../skills/workflow/scripts/risk-classes.mts', import.meta.url));
  const ok = spawnSync(process.execPath, [script], { env: { ...ENV, CEDARLOOM_SKILLS_DIR: pkg }, encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stderr);
  assert.ok(ok.stdout.includes('Canonical intro from skills.'));

  const missing = spawnSync(process.execPath, [script], { env: { ...ENV, CEDARLOOM_SKILLS_DIR: join(pkg, 'absent'), HOME: join(pkg, 'empty-home'), CLAUDE_CONFIG_DIR: join(pkg, 'empty-claude'), CODEX_HOME: join(pkg, 'empty-codex'), ANTIGRAVITY_HOME: join(pkg, 'empty-agy'), COPILOT_HOME: join(pkg, 'empty-copilot') }, encoding: 'utf8' });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /install the cedarloom-skills plugin/);
});
