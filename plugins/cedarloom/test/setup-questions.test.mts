import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../skills/setup/scripts/questions.mts', import.meta.url));

// A detection report: Claude Code and Codex installed, no sandbox, GitHub issues with gh, no review bots, no AGENTS.md.
const FACTS = {
  agents: { claude: true, codex: true, antigravity: false, opencode: false },
  containers: { podman: true, docker: false, devcontainerCli: true, config: null as string | null },
  sandbox: { value: 'none', srt: false },
  tracker: { repository: 'github', issues: 'github', cli: { gh: true, glab: false, tea: false, fj: false, az: false } },
  reviewBots: [],
  rules: { feature: true, extra: false },
  repo: 'Acme/App',
  files: { 'AGENTS.md': false, 'CLAUDE.md': false, 'cedarloom.json': false, '.github/ISSUE_TEMPLATE': false, 'release-please-config.json': false },
};

// The next round for these answers: its exit code, the ids it prints, and per question its options (or recommendation) and per
// decision its id.
function next(answers: Record<string, string>, facts = FACTS) {
  const dir = mkdtempSync(join(tmpdir(), 'setup-questions-'));
  writeFileSync(join(dir, 'facts.json'), JSON.stringify(facts));
  writeFileSync(join(dir, 'answers.json'), JSON.stringify(answers));
  const r = spawnSync(process.execPath, [SCRIPT, join(dir, 'facts.json'), join(dir, 'answers.json'), join(dir, 'payload.json')], { encoding: 'utf8', env: { ...process.env, XDG_CONFIG_HOME: '/home/me/.config' } });
  if (r.status !== 0) return { status: r.status, error: r.stderr.trim() };
  const out = JSON.parse(readFileSync(join(dir, 'payload.json'), 'utf8')) as { questions: { options?: Record<string, unknown>; recommended: string }[]; decisions: { id: string }[] };
  return { status: 0, ids: r.stdout, asks: out.questions.map((q) => (q.options ? Object.keys(q.options) : q.recommended)), recommended: out.questions.map((q) => q.recommended), decided: out.decisions.map((d) => d.id) };
}

test('setup questions: round 1 asks the areas, the missing ones recommended, and which installed agents the project uses', () => {
  const first = next({});
  assert.deepEqual([first.ids, first.recommended], ['1 areas\n2 agents\n', ['cedarloom, sandbox, reviewBots, agents-md', 'claude, codex']]);
  // One agent installed: settled, not asked; an answer may repeat it, not change it.
  const alone = { ...FACTS, agents: { claude: true, codex: false, antigravity: false, opencode: false } };
  const one = next({}, alone);
  assert.deepEqual([one.recommended!.length, one.decided], [1, ['agents']]);
  assert.equal(next({ areas: 'agents-md', agents: 'claude' }, alone).status, 0);
  assert.equal(next({ areas: 'agents-md', agents: 'codex' }, alone).status, 2);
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
  assert.deepEqual([podman.asks, podman.recommended![0], podman.decided], [[['existing', 'new'], ['token', 'app']], 'new', ['sandbox.keys', 'codex.key']]);
  // A dev container config there: it is recommended.
  const withConfig = { ...FACTS, containers: { ...FACTS.containers, config: '.devcontainer/devcontainer.json' } };
  assert.equal(next({ ...base, sandbox: 'podman' }, withConfig).recommended![0], 'existing');
  // podman missing: installing it is a step of its own.
  assert.deepEqual(next({ ...base, sandbox: 'podman' }, { ...withConfig, containers: { ...withConfig.containers, podman: false } }).decided, ['sandbox.keys', 'container.podman', 'codex.key']);
});

test('setup questions: each tracker and models choice opens its own questions', () => {
  const base = { areas: 'tracker, models, reviewBots', agents: 'claude', 'tracker.scope': 'local', 'models.scope': 'project', 'reviewBots.scope': 'project' };
  assert.deepEqual(next({ ...base, tracker: 'github', models: 'default', reviewBots: 'none' }).asks, []);
  assert.deepEqual(next({ ...base, tracker: 'jira', models: 'custom', reviewBots: 'coderabbitai[bot]' }).asks, [['cloud', 'datacenter'], 'only you', ['fast', 'standard', 'frontier'], ['fast', 'standard', 'frontier']]);
  const gitlab = next({ ...base, tracker: 'gitlab', models: 'default', reviewBots: 'none' });
  assert.deepEqual([gitlab.asks, gitlab.decided], [[], ['tracker.cli.gitlab']]);
});

test('setup questions: AGENTS.md alone asks where the commands run; Antigravity alone is never offered the container', () => {
  const antigravity = { ...FACTS, agents: { claude: true, codex: false, antigravity: true, opencode: false }, containers: { ...FACTS.containers, config: '.devcontainer/devcontainer.json' } };
  // Without a config, AGENTS.md alone settles the host; with one, it asks.
  const md = next({ areas: 'agents-md', agents: 'claude' });
  assert.deepEqual([md.ids, md.decided], ['no question left\n', ['agents-md.scope', 'devcontainer']]);
  assert.deepEqual([next({ areas: 'agents-md', agents: 'claude', devcontainer: 'host' }).status, next({ areas: 'agents-md', agents: 'claude', devcontainer: 'container' }).status], [0, 2]);
  assert.deepEqual(next({ areas: 'agents-md', agents: 'claude' }, antigravity).asks, [['host', 'container', 'host-agent']]);
  const r = next({ areas: 'devcontainer', agents: 'antigravity' }, antigravity);
  assert.deepEqual([r.asks, r.recommended], [[['host', 'host-agent']], ['host-agent']]);
  // The dev container area without a config: the container, and the offer of one.
  assert.deepEqual(next({ areas: 'devcontainer', agents: 'claude', devcontainer: 'container' }).asks, [['yes', 'no']]);
  assert.equal(next({ areas: 'devcontainer', agents: 'claude' }).recommended![0], 'container');
});

test('setup questions: a scope question offers the scopes x-scopes allows; one allowed scope is settled', () => {
  const r = next({ areas: 'sandbox, tracker, models, rules', agents: 'claude' });
  assert.deepEqual(r.asks!.slice(0, 2), [['user', 'local'], ['user', 'project', 'local']]);
  assert.deepEqual(r.decided, ['sandbox.scope']);
  // Local rules: the file in the CedarLoom config folder, named for the repository.
  assert.deepEqual(next({ areas: 'rules', agents: 'claude', rules: 'local' }).asks, ['/home/me/.config/cedarloom/rules/acme-app.md']);
});

test('setup questions: an answer no open question takes is refused', () => {
  assert.equal(next({ areas: 'sandbox', agents: 'claude', sandbox: 'lxc' }).status, 2);
  assert.equal(next({ areas: 'sandbox', agents: 'claude', tracker: 'github' }).status, 2);
  assert.equal(next({ areas: 'sandbox, wifi', agents: 'claude' }).status, 2);
});
