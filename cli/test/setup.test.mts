import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { SESSION_MARKS } from '../../packages/hosts/src/agents.mts';
import { CLI, fakeHost, fakeHostRules, inRepository, PLUGINS, setup, VERSION } from './fixtures.mts';

// The answer comes from a pipe that counts as a terminal.
function terminal(home: string) {
  const file = join(home, 'terminal.mjs');
  writeFileSync(file, 'process.stdin.isTTY = true;\n');
  return file;
}

// A run in that terminal in which each question gets answer as it comes: its output and how many it asked.
async function answering(home: string, env: NodeJS.ProcessEnv, answer: string, ...args: string[]) {
  const child = spawn(process.execPath, ['--import', terminal(home), CLI, 'setup', ...args], { env });
  let out = '', questions = 0;
  child.stdout.on('data', (chunk) => {
    out += String(chunk);
    for (const asked = out.split('[y/N] ').length - 1; questions < asked; questions++) child.stdin.write(`${answer}\n`);
  });
  child.stderr.on('data', (chunk) => { out += String(chunk); });
  const status = await new Promise((done) => child.on('close', done));
  assert.equal(status, 0, out);
  return { out, questions };
}

test('cli: setup basic path writes the missing user-config keys, the entry of the repository and the labels after one yes, and a second run changes nothing', () => {
  const { home, file, env } = setup('{}\n');
  const { folder } = inRepository(env);
  const bin = join(home, 'bin');
  mkdirSync(bin);
  symlinkSync((process.env['PATH'] ?? '').split(delimiter).map((f) => join(f, 'git')).find((f) => existsSync(f)) ?? '', join(bin, 'git'));
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\necho 2.1.354\n', { mode: 0o755 });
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

  // Only the agents --agents selects: Antigravity alone gets an entry too, and no Claude Code steps.
  const selected = run('--agents', 'antigravity');
  assert.equal(selected.status, 0, selected.stderr);
  assert.match(selected.stdout, /^agents found: antigravity;/m);
  assert.match(selected.stdout, /set agents antigravity$/m);
  assert.ok(selected.stdout.includes(`watch add Acme/Site ${folder}`), selected.stdout);
  assert.doesNotMatch(selected.stdout, /status line:/);

  // Without --yes and without a terminal: the plan, and nothing applied.
  const plan = run();
  assert.equal(plan.status, 0, plan.stderr);
  assert.match(plan.stdout, /set agents claude, antigravity$/m);
  assert.ok(plan.stdout.includes(`watch add Acme/Site ${folder}`), plan.stdout);
  assert.match(plan.stdout, /cl:needs-decision/);
  assert.match(plan.stdout, /^plugin to install at [\d.]+ in: Antigravity$/m);
  assert.match(plan.stdout, /nothing applied/);
  assert.match(plan.stdout, /\nnext: cedarloom setup .*\n$/);
  assert.equal(readFileSync(file, 'utf8'), '{}\n');
  assert.deepEqual(creates(), []);

  const applied = run('--yes');
  assert.equal(applied.status, 0, applied.stderr);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { agents: ['claude', 'antigravity'], repos: { 'Acme/Site': { path: folder } } });
  assert.deepEqual(creates().toSorted((a, b) => a.localeCompare(b)), ['cl:deferred', 'cl:effort:high', 'cl:effort:max', 'cl:effort:medium', 'cl:effort:xhigh', 'cl:follow-up', 'cl:from-backlog', 'cl:from-maintain', 'cl:hooks-ok', 'cl:model:fast', 'cl:model:frontier', 'cl:model:standard', 'cl:needs-decision', 'cl:needs-human', 'cl:needs-triage', 'cl:plan-accepted', 'cl:ready-for-agent', 'cl:refine', 'cl:removal-ok', 'cl:risk:critical', 'cl:risk:high', 'cl:risk:low', 'cl:risk:medium', 'cl:uncapped']);
  assert.match(applied.stdout, /^warnings:$/m);
  assert.match(applied.stdout, /\nnext: cedarloom start\n$/);

  const again = run('--yes');
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /nothing to change/);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { agents: ['claude', 'antigravity'], repos: { 'Acme/Site': { path: folder } } });
});

test('cli: setup --apply applies the plan --plan saved only while a new plan is the same, without asking', () => {
  const { home, file, env } = setup('{"agents":["claude"]}\n');
  const { folder } = inRepository(env);
  const bin = join(home, 'bin');
  mkdirSync(bin);
  symlinkSync((process.env['PATH'] ?? '').split(delimiter).map((f) => join(f, 'git')).find((f) => existsSync(f)) ?? '', join(bin, 'git'));
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\necho 2.1.354\n', { mode: 0o755 });
  // The repository's labels are the lines of the file labels; gh label create adds one.
  const existing = join(home, 'labels');
  const all = ['cl:ready-for-agent', 'cl:deferred', 'cl:follow-up', 'cl:from-backlog', 'cl:from-maintain', 'cl:needs-decision', 'cl:plan-accepted', 'cl:refine', 'cl:removal-ok', 'cl:needs-triage', 'cl:uncapped', 'cl:hooks-ok', 'cl:needs-human', 'cl:plan', 'cl:risk:low', 'cl:risk:medium', 'cl:risk:high', 'cl:risk:critical', 'cl:model:fast', 'cl:model:standard', 'cl:model:frontier', 'cl:effort:medium', 'cl:effort:high', 'cl:effort:xhigh', 'cl:effort:max'];
  writeFileSync(existing, all.filter((l) => l !== 'cl:needs-triage').join('\n'));
  writeFileSync(join(bin, 'gh'), `#!${process.execPath}
const { appendFileSync, readFileSync } = require('node:fs');
const args = process.argv.slice(2);
const names = () => readFileSync(${JSON.stringify(existing)}, 'utf8').split('\\n').filter(Boolean);
if (args[0] === 'label' && args[1] === 'list') console.log(JSON.stringify(names().map((name) => ({ name }))));
else if (args[0] === 'label' && args[1] === 'create') appendFileSync(${JSON.stringify(existing)}, '\\n' + args[2]);
else { console.error('HTTP 404: Not Found'); process.exit(1); }
`, { mode: 0o755 });
  // The entry is in the user config, so the labels are the whole plan.
  writeFileSync(file, JSON.stringify({ agents: ['claude'], repos: { 'Acme/Site': { path: folder } } }));
  const run = (...args: string[]) => spawnSync(process.execPath, [CLI, 'setup', ...args], { env: { ...env, PATH: bin }, encoding: 'utf8', cwd: folder });
  const plan = join(home, 'plan.json');
  const planned = run(folder, '--agents', 'claude', '--plan', plan, '--json');
  assert.equal(planned.status, 0, planned.stderr);
  // --json is the plan alone.
  const { repo, workMode, labels, steps, warnings } = JSON.parse(planned.stdout);
  assert.deepEqual([repo, workMode, labels.map((l: string) => l.split('\t')[0])], ['Acme/Site', 'maintain', ['cl:needs-triage']]);
  assert.ok(steps.some((s: string) => s.startsWith('work mode:')), planned.stdout);
  assert.ok(warnings.includes('On a machine other people use too, run agents in a sandbox or under a separate OS user.'), planned.stdout);
  assert.deepEqual(JSON.parse(readFileSync(plan, 'utf8')), JSON.parse(planned.stdout));
  // Another actor removes cl:needs-human: the new plan differs, so nothing is applied.
  writeFileSync(existing, all.filter((l) => l !== 'cl:needs-triage' && l !== 'cl:needs-human').join('\n'));
  const changed = run('--apply', plan);
  assert.equal(changed.status, 1, changed.stdout);
  assert.match(changed.stderr, /differs from the plan in/);
  assert.match(changed.stdout, /\nnext: cedarloom setup .* --plan .*plan\.json'?\n$/);
  assert.ok(!readFileSync(existing, 'utf8').includes('cl:needs-triage'));
  // The approved plan again: it applies without a question.
  writeFileSync(existing, all.filter((l) => l !== 'cl:needs-triage').join('\n'));
  const applied = run('--apply', plan);
  assert.equal(applied.status, 0, applied.stderr);
  assert.deepEqual(readFileSync(existing, 'utf8').split('\n').filter(Boolean).sort(), [...all].sort());
});

test('cli: setup names the command that adds a requested extension and both commits of one installed at another, and installs nothing', () => {
  const { home, env } = setup('{}\n');
  const { folder, project } = inRepository(env);
  const bin = join(home, 'bin'), store = join(home, 'state', 'cedarloom', 'extensions');
  mkdirSync(bin);
  symlinkSync((process.env['PATH'] ?? '').split(delimiter).map((f) => join(f, 'git')).find((f) => existsSync(f)) ?? '', join(bin, 'git'));
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\necho 2.1.354\n', { mode: 0o755 });
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\nif [ "$1 $2" = "label list" ]; then echo "[]"; elif [ "$1 $2" = "label create" ]; then exit 0; else echo "HTTP 404: Not Found" >&2; exit 1; fi\n', { mode: 0o755 });
  const [asked, held, added] = ['a'.repeat(40), 'b'.repeat(40), '2026-12-16T00:00:00Z'];
  const source = 'https://git.example.com/acme/held.git';
  writeFileSync(project, JSON.stringify({ extensions: [{ source: 'https://git.example.com/acme/absent.git', commit: asked }, { source, commit: asked }] }));
  mkdirSync(store, { recursive: true });
  const records = JSON.stringify({ held: { source, commit: held, approved: true, approvedCommit: held, approvedAt: added, added, manifest: { schemaVersion: 1, id: 'held', version: '1.0.0', description: 'Held.' } } });
  writeFileSync(join(store, 'extensions.json'), records);
  const offline = join(home, 'offline.mjs');
  writeFileSync(offline, "globalThis.fetch = async () => new Response('', { status: 404 });\n");
  const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, 'setup', folder, '--yes'], { env: { ...env, PATH: bin, NODE_OPTIONS: `${process.env['NODE_OPTIONS'] ?? ''} --import=${offline}` }, encoding: 'utf8' });
  assert.ok(stdout.includes(`Extension absent: missing (no rating); run cedarloom ext add https://git.example.com/acme/absent.git --commit ${asked}\n`), stdout + stderr);
  assert.ok(stdout.includes(`Extension held: installed at ${held}, and this repository asks for ${asked}\n`), stdout);
  assert.equal(status, 0, stderr);
  assert.deepEqual(readdirSync(store), ['extensions.json']);
  assert.equal(readFileSync(join(store, 'extensions.json'), 'utf8'), records);
});

test('cli: setup writes nothing when the user config changed after it read it', () => {
  const { home, file, env } = setup('{}\n');
  const { folder } = inRepository(env);
  const bin = join(home, 'bin');
  mkdirSync(bin);
  symlinkSync((process.env['PATH'] ?? '').split(delimiter).map((f) => join(f, 'git')).find((f) => existsSync(f)) ?? '', join(bin, 'git'));
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\necho 2.1.354\n', { mode: 0o755 });
  writeFileSync(join(bin, 'agy'), `#!/bin/sh\nif [ "$1" = models ]; then echo '{"agents":["claude"]}' > '${file}'; printf "gemini-4-neon-high\\ta\\ngemini-helium-high\\tb\\ngemini-helium-medium\\tc\\nclaude-opus-5-5-high\\td\\nclaude-sonnet-5-5-high\\te\\n"; else echo 1.0.0; fi\n`, { mode: 0o755 });
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\nif [ "$1 $2" = "label list" ]; then echo "[]"; elif [ "$1 $2" = "label create" ]; then exit 0; else echo "HTTP 404: Not Found" >&2; exit 1; fi\n', { mode: 0o755 });
  const applied = spawnSync(process.execPath, [CLI, 'setup', folder, '--yes'], { env: { ...env, PATH: bin }, encoding: 'utf8' });
  assert.equal(applied.status, 1, applied.stdout);
  assert.match(applied.stderr, /changed since the plan/);
  assert.equal(readFileSync(file, 'utf8'), '{"agents":["claude"]}\n');
});

test('cli: setup in a clone of another host names both provider settings and asks no host, until they are set', () => {
  const { home, env } = setup('{}\n');
  const { folder } = inRepository(env);
  const bin = join(home, 'bin'), log = join(home, 'gh.log');
  mkdirSync(bin);
  symlinkSync((process.env['PATH'] ?? '').split(delimiter).map((f) => join(f, 'git')).find((f) => existsSync(f)) ?? '', join(bin, 'git'));
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\necho 2.1.354\n', { mode: 0o755 });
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

test('cli: setup where no agent has the plugin installs it in the one agent found after a yes, and without a terminal changes nothing', () => {
  const { home, file, env } = setup('{}\n');
  const { folder } = inRepository(env);
  rmSync(join(home, 'claude', 'plugins'), { recursive: true });
  const bin = join(home, 'bin');
  mkdirSync(bin);
  symlinkSync((process.env['PATH'] ?? '').split(delimiter).map((f) => join(f, 'git')).find((f) => existsSync(f)) ?? '', join(bin, 'git'));
  // Antigravity alone: its plugin list names this checkout's plugin once installed.
  writeFileSync(join(bin, 'agy'), `#!/bin/sh\nif [ "$1" = models ]; then printf "gemini-4-neon-high\\ta\\ngemini-helium-high\\tb\\ngemini-helium-medium\\tc\\nclaude-opus-5-5-high\\td\\nclaude-sonnet-5-5-high\\te\\n"; elif [ "$1 $2" = "plugin install" ]; then : > "$HOME/agy-installed"; elif [ "$1 $2" = "plugin list" ]; then if [ -f "$HOME/agy-installed" ]; then printf '[{"name":"cedarloom","path":"%s","version":"%s"}]' '${join(PLUGINS, 'cedarloom')}' ${VERSION}; else echo []; fi; else echo 1.0.0; fi\n`, { mode: 0o755 });
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\nif [ "$1 $2" = "label list" ]; then echo "[]"; elif [ "$1 $2" != "label create" ]; then echo "HTTP 404: Not Found" >&2; exit 1; fi\n', { mode: 0o755 });
  // declined: in a terminal, with the answer to the first question.
  const run = Object.assign((...args: string[]) => spawnSync(process.execPath, [CLI, 'setup', folder, ...args], { env: { ...env, PATH: bin }, encoding: 'utf8' }), {
    declined: (answer: string) => spawnSync(process.execPath, ['--import', terminal(home), CLI, 'setup', folder], { env: { ...env, PATH: bin }, input: `${answer}\n`, encoding: 'utf8' }),
  });

  const asked = run();
  assert.equal(asked.status, 0, asked.stderr);
  assert.match(asked.stdout, /nothing applied: no terminal to ask/);
  assert.ok(asked.stdout.includes('cedarloom setup '), asked.stdout);
  assert.ok(!existsSync(join(home, 'agy-installed')));
  const declined = run.declined('n');
  assert.match(declined.stdout, /nothing applied\nnext: cedarloom setup .*\n$/);
  assert.ok(!existsSync(join(home, 'agy-installed')));
  assert.equal(readFileSync(file, 'utf8'), '{}\n');

  // The plan lists the install alone, which --apply applies.
  const saved = join(home, 'plan.json');
  const planned = run('--plan', saved, '--json');
  assert.equal(planned.status, 0, planned.stderr);
  const { repo, workMode, items, hosts } = JSON.parse(planned.stdout);
  assert.deepEqual([repo, workMode, items, hosts], ['Acme/Site', 'maintain', [], ['antigravity']]);
  assert.ok(!existsSync(join(home, 'agy-installed')));
  const installed = spawnSync(process.execPath, [CLI, 'setup', '--apply', saved], { env: { ...env, PATH: bin }, encoding: 'utf8' });
  assert.equal(installed.status, 0, installed.stderr);
  assert.ok(existsSync(join(home, 'agy-installed')));
  assert.equal(readFileSync(file, 'utf8'), '{}\n');

  const applied = run('--yes');
  assert.equal(applied.status, 0, applied.stderr);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).agents, ['antigravity']);
});

test('cli: setup in a terminal ends on each No, names mode maintain and the next command, and lists Codex\'s hook trust as a step', async () => {
  const { home, file, env } = setup('{}\n');
  const { folder } = inRepository(env);
  rmSync(join(home, 'claude', 'plugins'), { recursive: true });
  const bin = join(home, 'bin'), log = join(home, 'gh.log');
  mkdirSync(bin);
  symlinkSync((process.env['PATH'] ?? '').split(delimiter).map((f) => join(f, 'git')).find((f) => existsSync(f)) ?? '', join(bin, 'git'));
  // Codex alone, without a readable model list; the install is found by the plugin in its cache.
  writeFileSync(join(bin, 'codex'), '#!/bin/sh\nif [ "$1" = app-server ]; then exit 1; fi\necho 0.180.0\n', { mode: 0o755 });
  const codex = join(home, 'codex'), plugin = join(codex, 'plugins', 'cache', 'cedarloom', 'cedarloom', VERSION);
  // A folder of links: Codex's cache lists no linked version folder.
  mkdirSync(plugin, { recursive: true });
  for (const entry of readdirSync(join(PLUGINS, 'cedarloom'))) symlinkSync(join(PLUGINS, 'cedarloom', entry), join(plugin, entry));
  // A source tree's scripts import from two folders up.
  symlinkSync(join(PLUGINS, '..', 'packages'), join(plugin, '..', '..', 'packages'));
  writeFileSync(join(codex, 'config.toml'), '[plugins."cedarloom@cedarloom"]\nenabled = true\n');
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\necho "$*" >> '${log}'\nif [ "$1 $2" = "label list" ]; then echo "[]"; elif [ "$1 $2" = "label create" ]; then exit 0; else echo "HTTP 404: Not Found" >&2; exit 1; fi\n`, { mode: 0o755 });
  const { out, questions } = await answering(home, { ...env, PATH: bin, CODEX_HOME: codex }, 'n', folder);
  assert.equal(questions, 2, out);
  assert.match(out, /set agents codex$/m);
  assert.match(out, /work mode maintain: .*cedarloom mode Acme\/Site active/);
  assert.match(out, /your steps:\n(?: {2}.*\n)*? {2}Codex hooks: .*\/hooks/);
  assert.match(out, /nothing applied\nnext: cedarloom setup .*\n$/);
  assert.doesNotMatch(out, /claude|warnings:|missing at the host/i);
  assert.equal(readFileSync(file, 'utf8'), '{}\n');
});

test('cli: setup asks a first run three questions and prints no JSON, and only --rules sends a rule or offers the App, that with a sandbox alone', async () => {
  const { home, file, env } = setup('{}\n');
  // The user's own terminal, also where an agent runs this test.
  for (const mark of SESSION_MARKS) delete env[mark];
  const { folder } = inRepository(env);
  const host = fakeHost(home, (_capability, operation) => (operation === 'labelNames' ? [] : operation === 'applyRuleChange' ? null : undefined));
  const change = { method: 'POST', path: 'repos/Acme/Site/rulesets', body: { name: 'CedarLoom: pull requests' } };
  fakeHostRules(home, { 'Acme/Site': { branch: 'main', guarded: false, missing: ['main: Require a pull request', 'main: Block force pushes'], unread: [], uncertain: [], bypassed: [], changed: null, rules: {}, offers: [{ names: ['main: Require a pull request'], change }] } });
  rmSync(join(home, 'claude', 'plugins'), { recursive: true });
  const bin = join(home, 'bin'), installed = join(home, 'agy-installed');
  mkdirSync(bin);
  symlinkSync((process.env['PATH'] ?? '').split(delimiter).map((f) => join(f, 'git')).find((f) => existsSync(f)) ?? '', join(bin, 'git'));
  writeFileSync(join(bin, 'agy'), `#!/bin/sh\nif [ "$1" = models ]; then printf "gemini-4-neon-high\\ta\\ngemini-helium-high\\tb\\ngemini-helium-medium\\tc\\nclaude-opus-5-5-high\\td\\nclaude-sonnet-5-5-high\\te\\n"; elif [ "$1 $2" = "plugin install" ]; then : > '${installed}'; elif [ "$1 $2" = "plugin list" ]; then if [ -f '${installed}' ]; then printf '[{"name":"cedarloom","path":"%s","version":"%s"}]' '${join(home, 'host', 'plugins', 'cedarloom')}' ${VERSION}; else echo []; fi; else echo 1.0.0; fi\n`, { mode: 0o755 });
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\nif [ "$1 $2" != "label create" ]; then echo "HTTP 404: Not Found" >&2; exit 1; fi\n', { mode: 0o755 });
  const sent = () => host.calls().filter(([, operation]) => operation === 'applyRuleChange').length;
  const run = (...args: string[]) => answering(home, { ...env, PATH: bin }, 'y', folder, ...args);

  const first = await run();
  assert.equal(first.questions, 3, first.out);
  assert.doesNotMatch(first.out, /[{}]|\["|Proposed roles/);
  assert.match(first.out, /^agents found: antigravity; their models: cedarloom setup .* --models$/m);
  assert.match(first.out, /^missing at the host: 2 rules and settings; .*: cedarloom setup .* --rules$/m);
  assert.equal(sent(), 0);
  assert.match((await run('--models')).out, /Proposed roles, balanced[^]*Proposed roles, strict/);

  const rules = await run('--rules');
  assert.equal(rules.questions, 1, rules.out);
  assert.match(rules.out, /main: Block force pushes/);
  assert.equal(sent(), 1);
  // A sandbox opens the App's step; without its client ID nothing is set.
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), sandbox: 'podman' }));
  const child = spawnSync(process.execPath, ['--import', terminal(home), CLI, 'setup', folder, '--rules'], { env: { ...env, PATH: bin }, input: 'n\n', encoding: 'utf8' });
  assert.match(child.stdout, /GitHub App of your own/);
  assert.doesNotMatch(rules.out, /GitHub App/);
});

test('cli: setup names a folder that is no clone, an unknown host, a missing login and no agent each by its own code', () => {
  const { home, env } = setup('{}\n');
  const { folder } = inRepository(env);
  fakeHost(home, () => new Error('gh: To get started with GitHub CLI, please run:  gh auth login'));
  const bin = join(home, 'bin'), empty = join(home, 'empty');
  mkdirSync(bin);
  mkdirSync(empty);
  symlinkSync((process.env['PATH'] ?? '').split(delimiter).map((f) => join(f, 'git')).find((f) => existsSync(f)) ?? '', join(bin, 'git'));
  const code = (path: string) => JSON.parse(spawnSync(process.execPath, [CLI, 'setup', path, '--plan', join(home, 'plan.json'), '--json'], { env: { ...env, PATH: bin }, encoding: 'utf8' }).stdout).error.code;
  assert.equal(code(empty), 'folder.not-a-clone');
  assert.equal(code(folder), 'agent.missing');
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\necho 2.1.354\n', { mode: 0o755 });
  assert.equal(code(folder), 'login.missing');
  assert.equal(spawnSync('git', ['-C', folder, 'remote', 'set-url', 'origin', 'https://git.example.com/acme/app.git']).status, 0);
  assert.equal(code(folder), 'host.unknown');
});

test('cli: setup --machine outside a clone names what is missing, installs the plugin and sets the models after its yes', async () => {
  const { home, file, env } = setup('{}\n');
  for (const mark of SESSION_MARKS) delete env[mark];
  rmSync(join(home, 'claude', 'plugins'), { recursive: true });
  const bin = join(home, 'bin'), installed = join(home, 'agy-installed');
  mkdirSync(bin);
  const run = (...args: string[]) => spawnSync(process.execPath, [CLI, 'setup', '--machine', ...args], { cwd: home, env: { ...env, PATH: bin }, encoding: 'utf8' });

  // Nothing on PATH: each agent, git and gh with where to get it.
  const bare = run('--json');
  assert.equal(bare.status, 0, bare.stderr);
  const none = JSON.parse(bare.stdout);
  assert.deepEqual([none.agents, none.git, none.repository.found, none.hosts, none.items], [[], false, false, [], []]);
  for (const part of ['(claude): https://code.claude.com/docs/en/setup', '(codex): ', 'install git: https://git-scm.com/downloads', '(gh): https://cli.github.com/']) assert.ok(none.steps.some((s: string) => s.includes(part)), bare.stdout);

  writeFileSync(join(bin, 'agy'), `#!/bin/sh\nif [ "$1" = models ]; then printf "gemini-4-neon-high\\ta\\ngemini-helium-high\\tb\\ngemini-helium-medium\\tc\\nclaude-opus-5-5-high\\td\\nclaude-sonnet-5-5-high\\te\\n"; elif [ "$1 $2" = "plugin install" ]; then : > '${installed}'; elif [ "$1 $2" = "plugin list" ]; then if [ -f '${installed}' ]; then printf '[{"name":"cedarloom","path":"%s","version":"%s"}]' '${join(PLUGINS, 'cedarloom')}' ${VERSION}; else echo []; fi; else echo 1.0.0; fi\n`, { mode: 0o755 });
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });

  // Before any agent has the plugin, and without a terminal: nothing applied.
  const plan = JSON.parse(run('--json').stdout);
  assert.deepEqual([plan.agents, plan.repository.login, plan.hosts], [[{ agent: 'antigravity', plugin: null, signedIn: null, signIn: 'agy' }], false, ['antigravity']]);
  assert.ok(plan.steps.includes('log in to GitHub: gh auth login'), JSON.stringify(plan.steps));
  assert.match(run().stdout, /nothing applied: no terminal to ask/);
  assert.ok(!existsSync(installed));

  // A yes to the install, then one to the models.
  const child = spawn(process.execPath, ['--import', terminal(home), CLI, 'setup', '--machine'], { cwd: home, env: { ...env, PATH: bin } });
  let out = '', questions = 0;
  child.stdout.on('data', (chunk) => {
    out += String(chunk);
    for (const asked = out.split('[y/N] ').length - 1; questions < asked; questions++) child.stdin.write('y\n');
  });
  child.stderr.on('data', (chunk) => { out += String(chunk); });
  assert.equal(await new Promise((done) => child.on('close', done)), 0, out);
  assert.equal(questions, 2, out);
  assert.ok(existsSync(installed), out);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).agents, ['antigravity'], out);

  // Models that cannot be proposed fail a run with --yes, which would else look done.
  const failed = spawnSync(process.execPath, [CLI, 'setup', '--machine', '--yes'], { cwd: home, env: { ...env, PATH: bin, TMPDIR: join(home, 'none') }, encoding: 'utf8' });
  assert.equal(failed.status, 1, failed.stdout);
  assert.match(failed.stderr, /models: not proposed/);
});
