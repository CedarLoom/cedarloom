import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../skills/setup/scripts/questions.mts', import.meta.url));

// A detection report: Claude Code and Codex installed, no sandbox, GitHub issues with gh, no review bots, no AGENTS.md.
const FACTS = {
  agents: { claude: true, codex: true, agy: false, opencode: false },
  containers: { podman: true, docker: false, devcontainerCli: true, config: null },
  sandbox: { value: 'none', srt: false },
  tracker: { repository: 'github', issues: 'github', cli: { gh: true, glab: false, tea: false, fj: false, az: false } },
  reviewBots: [],
  rules: { feature: true, extra: false },
  repo: 'Acme/App',
  files: { 'AGENTS.md': false, 'CLAUDE.md': false, 'cedarloom.json': false, '.github/ISSUE_TEMPLATE': false, 'release-please-config.json': false },
};

// The next round for these answers: its exit code, and per question its options (or recommendation) and per decision its id.
function next(answers, facts = FACTS) {
  const dir = mkdtempSync(join(tmpdir(), 'setup-questions-'));
  writeFileSync(join(dir, 'facts.json'), JSON.stringify(facts));
  writeFileSync(join(dir, 'answers.json'), JSON.stringify(answers));
  const r = spawnSync(process.execPath, [SCRIPT, join(dir, 'facts.json'), join(dir, 'answers.json')], { encoding: 'utf8', env: { ...process.env, XDG_CONFIG_HOME: '/home/me/.config' } });
  if (r.status !== 0) return { status: r.status, error: r.stderr.trim() };
  const out = JSON.parse(r.stdout);
  return { status: 0, asks: out.questions.map((q) => (q.options ? Object.keys(q.options) : q.recommended)), recommended: out.questions.map((q) => q.recommended), decided: out.decisions.map((d) => d.id) };
}

test('setup questions: round 1 asks the areas, the missing ones recommended, and which installed agents the project uses', () => {
  assert.deepEqual(next({}).recommended, ['cedarloom, sandbox, reviewBots, agents-md', 'claude, codex']);
  // One agent installed: settled, not asked.
  const one = next({}, { ...FACTS, agents: { claude: true, codex: false, agy: false, opencode: false } });
  assert.deepEqual([one.recommended.length, one.decided], [1, ['agents']]);
});

test('setup questions: no sandbox asks nothing more; srt opens only the srt questions; the options follow the agents', () => {
  const base = { areas: 'sandbox', agents: 'claude, codex' };
  assert.deepEqual(next(base).asks, [['none', 'srt', 'podman', 'docker']]);
  assert.deepEqual(next({ ...base, agents: 'codex' }).asks, [['none', 'podman', 'docker']]);
  const none = next({ ...base, sandbox: 'none' });
  assert.deepEqual([none.asks, none.decided], [[], ['sandbox.scope']]);
  const srt = next({ ...base, sandbox: 'srt' });
  assert.deepEqual([srt.asks, srt.decided], [[['no', 'yes'], ['token', 'app']], ['srt.install', 'sandbox.keys']]);
  const podman = next({ ...base, sandbox: 'podman' });
  assert.deepEqual([podman.asks, podman.recommended[0], podman.decided], [[['existing', 'new'], ['token', 'app']], 'new', ['sandbox.keys', 'codex.key']]);
  // A dev container config there: it is recommended.
  assert.equal(next({ ...base, sandbox: 'podman' }, { ...FACTS, containers: { ...FACTS.containers, config: '.devcontainer/devcontainer.json' } }).recommended[0], 'existing');
});

test('setup questions: each tracker, models choice and review bot answer opens its own questions', () => {
  const base = { areas: 'tracker, models, reviewBots', agents: 'claude', 'tracker.scope': 'local', 'models.scope': 'project', 'reviewBots.scope': 'project' };
  assert.deepEqual(next({ ...base, tracker: 'github', models: 'default', reviewBots: 'none' }).asks, []);
  assert.deepEqual(next({ ...base, tracker: 'jira', models: 'custom', reviewBots: 'coderabbitai[bot]' }).asks, [['cloud', 'datacenter'], 'only you', ['fast', 'standard', 'frontier'], ['fast', 'standard', 'frontier'], ['all', 'low', 'routine']]);
  const gitlab = next({ ...base, tracker: 'gitlab', models: 'default', reviewBots: 'none' });
  assert.deepEqual([gitlab.asks, gitlab.decided], [[], ['tracker.cli.gitlab']]);
});

test('setup questions: a scope question offers the scopes x-scopes allows; one allowed scope is settled', () => {
  const r = next({ areas: 'sandbox, tracker, models, rules', agents: 'claude' });
  assert.deepEqual(r.asks.slice(0, 2), [['user', 'local'], ['user', 'project', 'local']]);
  assert.deepEqual(r.decided, ['sandbox.scope']);
  // Local rules: the file in the CedarLoom config folder, named for the repository.
  assert.deepEqual(next({ areas: 'rules', agents: 'claude', rules: 'local' }).asks, ['/home/me/.config/cedarloom/acme-app.md']);
});

test('setup questions: an answer no open question takes is refused', () => {
  assert.equal(next({ areas: 'sandbox', agents: 'claude', sandbox: 'lxc' }).status, 2);
  assert.equal(next({ areas: 'sandbox', agents: 'claude', tracker: 'github' }).status, 2);
  assert.equal(next({ areas: 'sandbox, wifi', agents: 'claude' }).status, 2);
});
