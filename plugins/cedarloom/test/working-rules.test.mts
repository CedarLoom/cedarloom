import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { brokenConfig } from '../../../packages/shared/test/broken-config.mts';

const HOOK = fileURLToPath(new URL('../hooks/working-rules.mts', import.meta.url));
const ENV = process.env;
// A user config that holds features, as XDG_CONFIG_HOME for the hook.
const config = (features) => {
  const home = mkdtempSync(join(tmpdir(), 'working-rules-config-'));
  mkdirSync(join(home, 'cedarloom'));
  writeFileSync(join(home, 'cedarloom', 'cedarloom.json'), JSON.stringify({ features }));
  return { XDG_CONFIG_HOME: home };
};
const SESSION = { hook_event_name: 'SessionStart', source: 'startup' };
const CONFIG = fileURLToPath(new URL('../../../packages/config/src/config.mts', import.meta.url));

test('working rules hook: the session start prints the gates line of flow.gates beside the model line', () => {
  const home = mkdtempSync(join(tmpdir(), 'working-rules-config-'));
  mkdirSync(join(home, 'cedarloom'));
  writeFileSync(join(home, 'cedarloom', 'cedarloom.json'), JSON.stringify({ flow: { gates: { routine: { fixRounds: 3, recheck: 'never' } } } }));
  const project = mkdtempSync(join(tmpdir(), 'working-rules-project-'));
  const r = spawnSync(process.execPath, [CONFIG, project, '--hook'], { env: { ...ENV, XDG_CONFIG_HOME: home, HOME: home }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const lines = JSON.parse(r.stdout).hookSpecificOutput.additionalContext.split('\n');
  assert.ok(lines.includes('CedarLoom gates: routine review 1, fixRounds 3, recheck never; elevated review 1, fixRounds 1, recheck blocking; critical review 1, fixRounds 2, recheck always, spec, securityReview.'), lines.join('\n'));
});
const run = (input, { env = {}, args = [] } = {}) => {
  const r = spawnSync(process.execPath, [HOOK, ...args], { input: JSON.stringify(input), env: { ...ENV, ...env }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout === '' ? null : JSON.parse(r.stdout).hookSpecificOutput;
};

test('working rules hook: adds the rules at session start by default and nothing when the feature rules is off', () => {
  const out = run(SESSION);
  assert.equal(out.hookEventName, 'SessionStart');
  assert.ok(out.additionalContext.trim());
  assert.equal(run(SESSION, { env: config({ rules: false }) }), null);
});

test('working rules hook: adds Write for the reader after the rules, in Claude Code unless its settings select the output style that carries it', () => {
  const style = /\n## Claims carry evidence\n[\s\S]*\n## Write for the reader\n/;
  const user = mkdtempSync(join(tmpdir(), 'working-rules-claude-'));
  const project = mkdtempSync(join(tmpdir(), 'working-rules-project-'));
  const env = { CLAUDE_CONFIG_DIR: user, CLAUDE_PROJECT_DIR: project };
  assert.ok(style.test(run(SESSION, { env, args: ['--agent', 'codex'] }).additionalContext));
  assert.ok(style.test(run(SESSION, { env }).additionalContext));
  writeFileSync(join(user, 'settings.json'), JSON.stringify({ outputStyle: 'cedarloom:CedarLoom' }));
  assert.ok(!run(SESSION, { env }).additionalContext.includes('## Write for the reader'));
  // The local settings outrank the user's.
  mkdirSync(join(project, '.claude'));
  writeFileSync(join(project, '.claude', 'settings.local.json'), JSON.stringify({ outputStyle: 'Explanatory' }));
  assert.ok(style.test(run(SESSION, { env }).additionalContext));
});

test('working rules hook: gives a subagent Safe by default and Claims carry evidence alone, a cedarloom agent nothing, and nothing when the feature rules is off', () => {
  const subagent = (agent_type) => ({ hook_event_name: 'SubagentStart', agent_id: 'agent-1', agent_type });
  const out = run(subagent('Explore'), { env: organization('Org rule: none.\n').env });
  assert.equal(out.hookEventName, 'SubagentStart');
  assert.ok(out.additionalContext.startsWith('## Safe by default\n'));
  assert.deepEqual(out.additionalContext.match(/^#+ .*/gm), ['## Safe by default', '## Claims carry evidence']);
  assert.equal(run(subagent('cedarloom:review')), null);
  // Codex names the plugin's agents cedarloom-<agent>; in Claude Code that name is another agent's.
  assert.equal(run(subagent('cedarloom-review'), { args: ['--agent', 'codex'] }), null);
  assert.notEqual(run(subagent('cedarloom-helper')), null);
  assert.equal(run(subagent('Explore'), { env: config({ rules: false }) }), null);
});

test('working rules hook: a missing rules file adds nothing, warns the user and the session starts', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'working-rules-')));
  mkdirSync(join(root, 'hooks'));
  mkdirSync(join(root, 'core'));
  copyFileSync(HOOK, join(root, 'hooks', 'working-rules.mts'));
  copyFileSync(new URL('../../../packages/config/src/hook-config.mts', import.meta.url), join(root, 'core', 'hook-config.mts'));
  const core = fileURLToPath(new URL('../core', import.meta.url));
  for (const name of readdirSync(core)) if (name !== 'hook-config.mts') symlinkSync(join(core, name), join(root, 'core', name));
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
const organization = (text, other = {}, raw) => {
  const home = mkdtempSync(join(tmpdir(), 'working-rules-org-'));
  mkdirSync(join(home, 'cedarloom'));
  const file = join(home, 'org.md');
  if (text !== undefined) writeFileSync(file, text);
  writeFileSync(join(home, 'cedarloom', 'cedarloom.json'), raw ?? JSON.stringify({ rules: { extra: file }, ...other }));
  return { file, env: { XDG_CONFIG_HOME: home } };
};
const start = (env) => {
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

// A user config whose repos section for Acme/App (matched without case) names a local rules file with text when given, and a git repository whose origin is origin.
const local = (text, origin) => {
  const home = mkdtempSync(join(tmpdir(), 'working-rules-local-'));
  mkdirSync(join(home, 'cedarloom'));
  const file = join(home, 'app-rules.md');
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

test('working rules hook and workflow risk-classes script load canonical risk classes from @cedarloom/skills', () => {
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
  const out = run(SESSION, { env: { CEDARLOOM_SKILLS_DIR: pkg } });
  assert.ok(out.additionalContext.startsWith('# Working rules\n'));
  assert.ok(out.additionalContext.includes('## Classify the risk\n\nCanonical intro from skills.'));
  assert.ok(out.additionalContext.includes('### Classes\n\n- **Critical**: canonical critical rule.'));
  assert.ok(out.additionalContext.includes('### Escalation rules'));
  assert.ok(!out.additionalContext.includes('Omitted from global rules.'));
  assert.ok(out.additionalContext.includes('## Claims carry evidence\n'));

  const script = fileURLToPath(new URL('../skills/workflow/scripts/risk-classes.mts', import.meta.url));
  const ok = spawnSync(process.execPath, [script], { env: { ...ENV, CEDARLOOM_SKILLS_DIR: pkg }, encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stderr);
  assert.ok(ok.stdout.includes('Canonical intro from skills.'));

  const missing = spawnSync(process.execPath, [script], { env: { ...ENV, CEDARLOOM_SKILLS_DIR: join(pkg, 'absent'), HOME: join(pkg, 'empty-home'), CLAUDE_CONFIG_DIR: join(pkg, 'empty-claude'), CODEX_HOME: join(pkg, 'empty-codex'), ANTIGRAVITY_HOME: join(pkg, 'empty-agy'), COPILOT_HOME: join(pkg, 'empty-copilot') }, encoding: 'utf8' });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /@cedarloom\/skills@\d+\.\d+\.\d+/);
});
