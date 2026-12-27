import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { delimiter, join, resolve } from 'node:path';
import { test } from 'node:test';
import { CLI, inRepository, parses, setup, VERSION } from './fixtures.mts';

test('setup: its arguments, and the wrong ones refused', async () => {
  await parses([
    [['setup'], { name: 'setup', path: process.cwd(), yes: false }],
    [['setup', '--yes', 'repo'], { name: 'setup', path: resolve('repo'), yes: true }],
    [['setup', '--agents', 'codex,agy,copilot'], { name: 'setup', path: process.cwd(), yes: false, agents: ['codex', 'agy', 'copilot'] }],
    [['setup', 'repo', '--yes', '--agents', 'claude'], { name: 'setup', path: resolve('repo'), yes: true, agents: ['claude'] }],
    [['setup', '--plan', 'plan.json', '--agents', 'claude'], { name: 'setup', path: process.cwd(), yes: false, agents: ['claude'], plan: resolve('plan.json') }],
    [['setup', '--apply', 'plan.json'], { name: 'setup', path: process.cwd(), yes: false, apply: resolve('plan.json') }],
  ], [
    ['setup', 'a', 'b'], ['setup', '--yes', '--yes'], ['setup', '-y'], ['setup', '--agents'], ['setup', '--agents', 'claude,vim'],
    ['setup', '--agents', 'claude', '--agents', 'codex'], ['setup', '--apply', 'p.json', '--yes'], ['setup', '--apply', 'p.json', 'repo'],
    ['setup', '--plan']
  ]);
});

test('cli: setup basic path writes the missing user-config keys, the watch entry and the labels after one yes, and a second run changes nothing', () => {
  const { home, file, env } = setup('{}\n');
  const { folder } = inRepository(env);
  const bin = join(home, 'bin');
  mkdirSync(bin);
  symlinkSync((process.env['PATH'] ?? '').split(delimiter).map((f) => join(f, 'git')).find((f) => existsSync(f)) ?? '', join(bin, 'git'));
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\necho 2.1.345\n', { mode: 0o755 });
  // Antigravity lists every model of its grade rows, so the balanced roles add it to agents.
  writeFileSync(join(bin, 'agy'), `#!/bin/sh\nif [ "$1" = models ]; then printf "gemini-4-neon-high\\ta\\ngemini-helium-high\\tb\\ngemini-helium-medium\\tc\\nclaude-opus-5-5-high\\td\\nclaude-sonnet-5-5-high\\te\\n"; elif [ "$1 $2" = "plugin install" ]; then : > "$HOME/agy-installed"; elif [ "$1 $2" = "plugin list" ]; then if [ -f "$HOME/agy-installed" ]; then printf '[{"name":"cedarloom","path":"%s","version":"%s"}]' "$HOME" ${VERSION}; else echo []; fi; else echo 1.0.0; fi\n`, { mode: 0o755 });
  const log = join(home, 'gh.log');
  writeFileSync(join(bin, 'gh'), `#!${process.execPath}
const { appendFileSync, existsSync, readFileSync } = require('node:fs');
const args = process.argv.slice(2);
const created = existsSync(${JSON.stringify(log)}) ? readFileSync(${JSON.stringify(log)}, 'utf8').split('\\n').filter(Boolean).map((l) => JSON.parse(l)[2]) : [];
if (args[0] === 'label' && args[1] === 'list') console.log(JSON.stringify(['cl:plan', ...created].map((name) => ({ name }))));
else if (args[0] === 'label' && args[1] === 'create') appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + '\\n');
else { console.error('HTTP 404: Not Found'); process.exit(1); }
`, { mode: 0o755 });
  const run = (...args: string[]) => spawnSync(process.execPath, [CLI, 'setup', folder, ...args], { env: { ...env, PATH: bin }, encoding: 'utf8' });
  const creates = () => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)[2]) : []);

  // Only the agents --agents selects: Antigravity alone gets no watch entry and no Claude Code steps.
  const selected = run('--agents', 'agy');
  assert.equal(selected.status, 0, selected.stderr);
  assert.match(selected.stdout, /agents: antigravity$/m);
  assert.ok(!/watch add|statusLine/.test(selected.stdout), selected.stdout);

  // Without --yes and without a terminal: the plan, and nothing applied.
  const plan = run();
  assert.equal(plan.status, 0, plan.stderr);
  assert.match(plan.stdout, /set agents \["claude","antigravity"\]/);
  assert.ok(plan.stdout.includes(`watch add Acme/Site ${folder}`), plan.stdout);
  assert.match(plan.stdout, /cl:needs-decision/);
  assert.match(plan.stdout, /^plugin to install at [\d.]+ in: Antigravity$/m);
  assert.match(plan.stdout, /nothing applied/);
  assert.equal(readFileSync(file, 'utf8'), '{}\n');
  assert.deepEqual(creates(), []);

  const applied = run('--yes');
  assert.equal(applied.status, 0, applied.stderr);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { agents: ['claude', 'antigravity'], watch: { owners: {}, repos: { 'Acme/Site': { path: folder } } } });
  assert.deepEqual(creates().toSorted((a, b) => a.localeCompare(b)), ['cl:deferred', 'cl:effort:high', 'cl:effort:max', 'cl:effort:medium', 'cl:effort:xhigh', 'cl:follow-up', 'cl:from-backlog', 'cl:from-maintain', 'cl:model:fast', 'cl:model:frontier', 'cl:model:standard', 'cl:needs-decision', 'cl:needs-human', 'cl:needs-triage', 'cl:plan-accepted', 'cl:refine', 'cl:removal-ok', 'cl:risk:critical', 'cl:risk:high', 'cl:risk:low', 'cl:risk:medium', 'cl:uncapped']);
  assert.match(applied.stdout, /^warnings:$/m);

  const again = run('--yes');
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /nothing to change/);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { agents: ['claude', 'antigravity'], watch: { owners: {}, repos: { 'Acme/Site': { path: folder } } } });
});

test('cli: setup --apply applies the plan --plan saved only while a new plan is the same, without asking', () => {
  const { home, file, env } = setup('{"agents":["claude"]}\n');
  const { folder } = inRepository(env);
  const bin = join(home, 'bin');
  mkdirSync(bin);
  symlinkSync((process.env['PATH'] ?? '').split(delimiter).map((f) => join(f, 'git')).find((f) => existsSync(f)) ?? '', join(bin, 'git'));
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\necho 2.1.345\n', { mode: 0o755 });
  // The repository's labels are the lines of the file labels; gh label create adds one.
  const existing = join(home, 'labels');
  const all = ['cl:deferred', 'cl:follow-up', 'cl:from-backlog', 'cl:from-maintain', 'cl:needs-decision', 'cl:plan-accepted', 'cl:refine', 'cl:removal-ok', 'cl:needs-triage', 'cl:uncapped', 'cl:needs-human', 'cl:plan', 'cl:risk:low', 'cl:risk:medium', 'cl:risk:high', 'cl:risk:critical', 'cl:model:fast', 'cl:model:standard', 'cl:model:frontier', 'cl:effort:medium', 'cl:effort:high', 'cl:effort:xhigh', 'cl:effort:max'];
  writeFileSync(existing, all.filter((l) => l !== 'cl:needs-triage').join('\n'));
  writeFileSync(join(bin, 'gh'), `#!${process.execPath}
const { appendFileSync, readFileSync } = require('node:fs');
const args = process.argv.slice(2);
const names = () => readFileSync(${JSON.stringify(existing)}, 'utf8').split('\\n').filter(Boolean);
if (args[0] === 'label' && args[1] === 'list') console.log(JSON.stringify(names().map((name) => ({ name }))));
else if (args[0] === 'label' && args[1] === 'create') appendFileSync(${JSON.stringify(existing)}, '\\n' + args[2]);
else { console.error('HTTP 404: Not Found'); process.exit(1); }
`, { mode: 0o755 });
  // The watch entry is in the user config, so the labels are the whole plan.
  writeFileSync(file, JSON.stringify({ agents: ['claude'], watch: { repos: { 'Acme/Site': { path: folder } } } }));
  const run = (...args: string[]) => spawnSync(process.execPath, [CLI, 'setup', ...args], { env: { ...env, PATH: bin }, encoding: 'utf8', cwd: folder });
  const plan = join(home, 'plan.json');
  const planned = run(folder, '--agents', 'claude', '--plan', plan);
  assert.equal(planned.status, 0, planned.stderr);
  assert.match(planned.stdout, /^ {2}cl:needs-triage/m);
  // Another actor removes cl:needs-human: the new plan differs, so nothing is applied.
  writeFileSync(existing, all.filter((l) => l !== 'cl:needs-triage' && l !== 'cl:needs-human').join('\n'));
  const changed = run('--apply', plan);
  assert.equal(changed.status, 1, changed.stdout);
  assert.match(changed.stderr, /differs from the plan in/);
  assert.ok(!readFileSync(existing, 'utf8').includes('cl:needs-triage'));
  // The approved plan again: it applies without a question.
  writeFileSync(existing, all.filter((l) => l !== 'cl:needs-triage').join('\n'));
  const applied = run('--apply', plan);
  assert.equal(applied.status, 0, applied.stderr);
  assert.deepEqual(readFileSync(existing, 'utf8').split('\n').filter(Boolean).sort(), [...all].sort());
  // A risk label by a class's old name is a step to rename it, and its new name is not created, as the rename would then fail.
  writeFileSync(existing, all.map((l) => (l === 'cl:risk:medium' ? 'cl:risk:routine' : l)).join('\n'));
  const renaming = run(folder, '--agents', 'claude');
  assert.equal(renaming.status, 0, renaming.stderr);
  assert.match(renaming.stdout, /label cl:risk:routine: .* rename it to cl:risk:medium/);
  assert.doesNotMatch(renaming.stdout, /^ {2}cl:risk:medium/m);
});

test('cli: setup writes nothing when the user config changed after it read it', () => {
  const { home, file, env } = setup('{}\n');
  const { folder } = inRepository(env);
  const bin = join(home, 'bin');
  mkdirSync(bin);
  symlinkSync((process.env['PATH'] ?? '').split(delimiter).map((f) => join(f, 'git')).find((f) => existsSync(f)) ?? '', join(bin, 'git'));
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\necho 2.1.345\n', { mode: 0o755 });
  writeFileSync(join(bin, 'agy'), `#!/bin/sh\nif [ "$1" = models ]; then echo '{"agents":["claude"]}' > '${file}'; printf "gemini-4-neon-high\\ta\\ngemini-helium-high\\tb\\ngemini-helium-medium\\tc\\nclaude-opus-5-5-high\\td\\nclaude-sonnet-5-5-high\\te\\n"; else echo 1.0.0; fi\n`, { mode: 0o755 });
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\nif [ "$1 $2" = "label list" ]; then echo "[]"; else echo "HTTP 404: Not Found" >&2; exit 1; fi\n', { mode: 0o755 });
  const applied = spawnSync(process.execPath, [CLI, 'setup', folder, '--yes'], { env: { ...env, PATH: bin }, encoding: 'utf8' });
  assert.equal(applied.status, 1, applied.stdout);
  assert.match(applied.stderr, /changed since the plan/);
  assert.equal(readFileSync(file, 'utf8'), '{"agents":["claude"]}\n');
});

test('cli: setup installs the plugin only in the hosts --agents selects, and prints no skills step where the install brings the bundle', () => {
  const { home, env } = setup('{"agents":["claude","copilot"]}\n');
  const { folder } = inRepository(env);
  const bin = join(home, 'bin');
  mkdirSync(bin);
  symlinkSync((process.env['PATH'] ?? '').split(delimiter).map((f) => join(f, 'git')).find((f) => existsSync(f)) ?? '', join(bin, 'git'));
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\necho 2.1.345\n', { mode: 0o755 });
  writeFileSync(join(bin, 'copilot'), '#!/bin/sh\necho 1.0.119\n', { mode: 0o755 });
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\nif [ "$1 $2" = "label list" ]; then echo "[]"; else echo "HTTP 404: Not Found" >&2; exit 1; fi\n', { mode: 0o755 });
  const plan = (agents: string) => {
    const out = spawnSync(process.execPath, [CLI, 'setup', folder, '--agents', agents], { env: { ...env, PATH: bin }, encoding: 'utf8' });
    assert.equal(out.status, 0, out.stderr);
    return out.stdout;
  };
  const both = plan('claude,copilot');
  assert.match(both, /^plugin to install at [\d.]+ in: Copilot CLI$/m);
  assert.doesNotMatch(both, /skills plugin \(Copilot CLI\)/);
  assert.doesNotMatch(plan('claude'), /plugin to install/);
});

test('cli: setup in a clone of another host names both provider settings and asks no host, until they are set', () => {
  const { home, env } = setup('{}\n');
  const { folder } = inRepository(env);
  const bin = join(home, 'bin'), log = join(home, 'gh.log');
  mkdirSync(bin);
  symlinkSync((process.env['PATH'] ?? '').split(delimiter).map((f) => join(f, 'git')).find((f) => existsSync(f)) ?? '', join(bin, 'git'));
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\necho 2.1.345\n', { mode: 0o755 });
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\necho "$*" >> '${log}'\nexit 1\n`, { mode: 0o755 });
  const cli = (...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { cwd: folder, env: { ...env, PATH: bin, GITEA_HOST: 'http://127.0.0.1:1' }, encoding: 'utf8' });
  const origin = (url: string) => assert.equal(spawnSync('git', ['-C', folder, 'remote', 'set-url', 'origin', url]).status, 0);
  const both = (name: string) => new RegExp(`config set --scope local providers\\.repository ${name} and cedarloom config set --scope local providers\\.issues ${name},`);

  origin('http://me:planted@127.0.0.1:1/acme/app.git');
  const refused = cli('setup');
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, both('gitea'));
  // The repository's setting alone leaves the issues on GitHub.
  assert.equal(cli('config', 'set', '--scope', 'local', 'providers.repository', 'gitea').status, 0);
  assert.match(cli('setup').stderr, both('gitea'));
  // A host no variable names.
  origin('https://me:planted@git.example.com/acme/app.git');
  const unknown = cli('setup');
  assert.match(unknown.stderr, /GITEA_HOST/);
  assert.match(unknown.stderr, both('<provider>'));
  assert.doesNotMatch(refused.stderr + unknown.stderr, /planted/);
  assert.equal(existsSync(log), false);
  // With both set it goes on, to the host itself, which does not answer here.
  origin('http://127.0.0.1:1/acme/app.git');
  assert.equal(cli('config', 'set', '--scope', 'local', 'providers.issues', 'gitea').status, 0);
  assert.doesNotMatch(cli('setup').stderr, /config set/);
});
