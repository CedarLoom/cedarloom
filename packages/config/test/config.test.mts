import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mock, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { AgentUsage, Windows } from '@cedarloom/hosts/agent/contract';
import type { Agent } from '@cedarloom/hosts/registry';
import type { Usage } from '../src/account-usage.mts';
import { buildFor, configFacts, inScope, modelLine, ownerSetting, pickReviewer, resolveConfig, resolveProviders } from '../src/config.mts';
import { waitsForMerge } from '../src/grade.mts';
import { parseHost } from '../src/host.mts';
import type { Resolved } from '../src/resolve.mts';
import { replay } from '../src/settings-actions.mts';
import type { Reviewer, Role } from '../src/settings-roles.mts';

const script = fileURLToPath(new URL('../src/config.mts', import.meta.url));

// A project folder and a config home, each with its file when given, the project a git repository when origin is given; returns the arguments of a lookup.
type Files = { user?: object | undefined; project?: object | undefined; origin?: string };
function setup({ user, project: projectDoc, origin }: Files = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'config-project-'));
  const config = mkdtempSync(join(tmpdir(), 'config-home-'));
  if (projectDoc !== undefined) writeFileSync(join(folder, 'cedarloom.json'), JSON.stringify(projectDoc));
  if (user !== undefined) {
    mkdirSync(join(config, 'cedarloom'));
    writeFileSync(join(config, 'cedarloom', 'cedarloom.json'), JSON.stringify(user));
  }
  if (origin !== undefined) {
    for (const args of [['init', '--quiet'], ['remote', 'add', 'origin', origin]]) assert.equal(spawnSync('git', ['-C', folder, ...args]).status, 0);
  }
  return { project: folder, env: { XDG_CONFIG_HOME: config, HOME: config } };
}

// A candidate, and a list of one Claude candidate as a role names it.
const candidate = (agent: Agent, model: string, effort?: string) => ({ agent, model, ...(effort ? { effort } : {}) });
const pair = (model: string, effort?: string) => [candidate('claude', model, effort)];
const claudeRun = (model: string, effort: string) => ['claude', '-p', '--output-format', 'json', '--strict-mcp-config', '--tools', 'Read,Grep,Glob', '--model', model, '--effort', effort];
const role = (model: string, effort: string, layer: string) => ({ candidates: pair(model, effort), layer });
const reviewRole = (model: string, effort: string, layer: string) => ({ candidates: [{ ...candidate('claude', model, effort), run: claudeRun(model, effort) }], layer });

// The reviewer of list at an index, which names candidates.
const reviewerAt = (list: Reviewer[], at = 0): Role => {
  const found = list[at];
  assert.ok(found && 'candidates' in found);
  return found;
};
// What a refusal says, and the file it names.
const refusal = (e: unknown) => e as Error & { file?: string };

void test('config: each list role comes from the highest layer that sets it, the local section found through origin ignoring case', () => {
  const at = setup({
    user: {
      models: { build: pair('opus', 'high'), review: [pair('opus', 'high')], light: pair('sonnet', 'high') },
      monitor: { folder: '/var/mishaps' },
      repos: { 'Owner/Repo': { models: { review: [pair('fable', 'medium')], light: pair('opus', 'medium') } }, 'owner/other': { models: { build: pair('fable', 'max') } } },
    },
    project: { models: { light: pair('opus', 'high') } },
    origin: 'git@github.com:owner/repo.git',
  });
  const { build, light, review } = resolveConfig(at).models;
  assert.deepEqual({ build, light }, { build: role('opus', 'high', 'user'), light: role('opus', 'high', 'project') });
  assert.deepEqual(review.map((r) => r.layer), ['user', 'local']);
});

void test('config: a repo layer may raise a role but not lower it below the first Claude candidate of the layers before it', () => {
  assert.deepEqual(resolveConfig(setup({ project: { models: { build: pair('opus', 'high') } } })).models.build, role('opus', 'high', 'project'));
  // A project raise keeps the owner's other agents' candidates after its own.
  const raised = setup({ user: { models: { build: [candidate('codex', 'gpt-x', 'high'), candidate('claude', 'opus', 'medium')] } }, project: { models: { build: pair('fable', 'high') } } });
  assert.deepEqual(resolveConfig(raised).models.build.candidates, [candidate('claude', 'fable', 'high'), candidate('codex', 'gpt-x', 'high')]);
  // So does a project grade, on each agent it does not name.
  const graded = setup({ user: { models: { build: [candidate('codex', 'gpt-x', 'high'), candidate('claude', 'opus', 'high')] } }, project: { models: { build: 'frontier' } } });
  assert.deepEqual(resolveConfig(graded).models.build, { grade: 'frontier', candidates: [candidate('claude', 'opus', 'high'), candidate('codex', 'gpt-x', 'high')], layer: 'project' });
  const local = (models: object) => ({ repos: { 'owner/repo': { models } } });
  for (const [files, message] of [
    [{ project: { models: { build: pair('haiku', 'max') } } }, /cedarloom\.json: models\.build\[0\] is haiku max, below frontier \(opus medium\) from the default layer: a repo config cannot lower a role/],
    [{ project: { models: { build: [candidate('claude', 'fable', 'high'), candidate('claude', 'haiku', 'max')] } } }, /models\.build\[1\] is haiku max, below frontier \(opus medium\) from the default layer/],
    [{ user: { models: { build: [candidate('codex', 'gpt-x', 'high'), candidate('claude', 'fable', 'medium')] } }, project: { models: { build: pair('opus', 'max') } } }, /models\.build\[0\] is opus max, below fable medium from the user layer/],
    [{ user: { models: { build: [candidate('codex', 'gpt-x', 'high')] } }, project: { models: { build: pair('haiku', 'medium') } } }, /models\.build\[0\] is haiku medium, below frontier \(opus medium\) from the default layer/],
    [{ project: { models: { light: pair('haiku', 'medium'), build: pair('haiku', 'high') } } }, /models\.build\[0\] is haiku high, below frontier \(opus medium\) from the default layer; models\.light\[0\] is haiku medium, below standard \(sonnet medium\)/],
    [{ user: { models: { build: pair('opus', 'high') }, ...local({ build: pair('opus', 'medium') }) } }, /repos\["owner\/repo"\]\.models\.build\[0\] is opus medium, below opus high from the user layer/],
    // A grade ranks by its Claude row.
    [{ project: { models: { build: 'fast' } } }, /cedarloom\.json: models\.build is fast \(haiku medium\), below frontier \(opus medium\) from the default layer/],
    [{ user: { models: { light: pair('fable', 'high') } }, project: { models: { light: 'frontier' } } }, /models\.light is frontier \(opus high\), below fable high from the user layer/],
    [{ user: { models: { build: pair('opus', 'high') }, ...local({ build: pair('fable', 'high') }) }, project: { models: { build: pair('opus', 'max') } } }, /cedarloom\.json: models\.build\[0\] is opus max, below fable high from the local layer/],
  ] as [Files, RegExp][]) assert.throws(() => resolveConfig({ ...setup(files), repo: 'owner/repo' }), message);
});

void test('config: a flat build value only critical work refuses applies to the other classes, and critical keeps its stricter value with an error naming it', () => {
  const at = setup({ project: { models: { build: 'standard' } } });
  const { models, errors } = resolveConfig(at);
  assert.deepEqual(models.levels.build.medium, { grade: 'standard', candidates: [candidate('claude', 'sonnet', 'medium')], layer: 'project' });
  assert.deepEqual(models.levels.build.high.candidates, [candidate('claude', 'sonnet', 'medium')]);
  assert.deepEqual(models.levels.build.critical.candidates, [candidate('claude', 'opus', 'medium')]);
  assert.deepEqual(errors, [`${join(at.project, 'cedarloom.json')}: models.build is standard (sonnet medium), below frontier (opus medium) from the default layer: critical work keeps the stricter model`]);
  // Refused by another class too, or named for the critical class itself, the same value is an attempt to lower it.
  assert.throws(() => resolveConfig(setup({ user: { models: { build: { high: 'frontier' } } }, project: { models: { build: 'standard' } } })), /cannot lower a role/);
  assert.throws(() => resolveConfig(setup({ project: { models: { build: { critical: 'standard' } } } })), /models\.build\.critical is standard \(sonnet medium\), below frontier.*cannot lower a role/);
});

void test('config: build by size: a size S issue starts on the S candidate, any other size on the candidates without a size; a repo layer cannot lower one', () => {
  const sized = { agent: 'claude', model: 'sonnet', effort: 'high', size: 'S', bench: 'default suite, 2026-12-01' };
  const { build } = resolveConfig(setup({ user: { models: { build: [candidate('claude', 'opus', 'high'), sized] } } })).models;
  assert.deepEqual(buildFor(build, 'S').candidates, [sized]);
  for (const size of ['M', null]) assert.deepEqual(buildFor(build, size).candidates, pair('opus', 'high'));
  for (const [files, message] of [
    [{ project: { models: { build: [candidate('claude', 'opus', 'high'), { ...sized, model: 'haiku' }] } } }, /models\.build\[1\] is haiku high, below frontier \(opus medium\) from the default layer/],
    [{ user: { models: { build: [sized] } } }, /models\.build: needs a candidate without size/],
    [{ user: { models: { build: [candidate('claude', 'opus', 'high'), { ...sized, bench: undefined }] } } }, /models\.build\[1\]\.bench: must cite the bench run/],
  ] as [Files, RegExp][]) assert.throws(() => resolveConfig(setup(files)), message);
});

void test('config: the project config names Claude candidates only; the user config names any agent, its list loading in order', () => {
  assert.throws(() => resolveConfig(setup({ project: { models: { build: [{ agent: 'codex', model: 'gpt-x', effort: 'high' }] } } })), /cedarloom\.json: models\.build\[0\]\.agent: a project config names Claude candidates only/);
  const at = setup({ user: { models: { light: [{ agent: 'claude', model: 'opus', effort: 'medium' }, { agent: 'antigravity', model: 'claude-opus-5-5-medium' }] } } });
  assert.deepEqual(resolveConfig(at).models.light, { candidates: [{ agent: 'claude', model: 'opus', effort: 'medium' }, { agent: 'antigravity', model: 'claude-opus-5-5-medium' }], layer: 'user' });
});

void test('config: the monitor roles take a grade or a candidate list from the user or local config, and a wrong value is refused', () => {
  const set = setup({ user: { models: { judge: 'fast', improve: pair('fable', 'high') }, repos: { 'owner/repo': { models: { analyze: 'frontier' } } } } });
  const { judge, improve, analyze } = resolveConfig({ ...set, repo: 'owner/repo' }).models;
  assert.deepEqual(judge, { grade: 'fast', candidates: pair('haiku', 'medium'), layer: 'user' });
  assert.deepEqual(improve, role('fable', 'high', 'user'));
  assert.deepEqual(analyze, { grade: 'frontier', candidates: pair('opus', 'high'), layer: 'local' });
  for (const [files, message] of [
    [{ user: { models: { judge: 'best' } } }, /models\.judge: must be a grade \(fast, standard, frontier\) or a non-empty list of candidates/],
    [{ user: { models: { improve: pair('sonnet', 'low') } } }, /models\.improve\[0\]\.effort: must be one of medium, high, xhigh, max/],
    [{ project: { models: { analyze: 'frontier' } } }, /cedarloom\.json: models\.analyze: a project config may not set it/],
  ] as [Files, RegExp][]) assert.throws(() => resolveConfig(setup(files)), message);
});

void test('config: a grade names its row on each agent of the user config\'s agents in their order, the user config replacing rows, and the verifier reads it', () => {
  const at = setup({ user: { agents: ['codex', 'claude'], grades: { codex: { frontier: { model: 'gpt-y', effort: 'xhigh' } }, claude: { frontier: { model: 'fable', effort: 'high' } } } } });
  const { models, verifier } = resolveConfig(at);
  assert.deepEqual(models.levels.build.medium, { grade: 'standard', effort: { low: 'medium', high: 'high' }, candidates: [candidate('codex', 'gpt-6.1-terra', 'medium'), candidate('claude', 'sonnet', 'medium')], layer: 'default', byRisk: true });
  assert.deepEqual(models.build, { grade: 'frontier', effort: { low: 'medium', high: 'high' }, candidates: [candidate('codex', 'gpt-y', 'medium'), candidate('claude', 'fable', 'medium')], layer: 'default', byRisk: true });
  assert.deepEqual(models.improve, { grade: 'frontier', candidates: [candidate('codex', 'gpt-y', 'xhigh'), candidate('claude', 'fable', 'high')], layer: 'default' });
  assert.deepEqual(reviewerAt(models.review, 0).candidates[0]?.run, ['codex', 'exec', '--json', '--sandbox', 'read-only', '--skip-git-repo-check', '-m', 'gpt-y', '-c', 'model_reasoning_effort="xhigh"', '-']);
  assert.deepEqual(reviewerAt(models.review, 0).candidates[1]?.run, claudeRun('fable', 'high'));
  assert.deepEqual(verifier, candidate('claude', 'fable', 'high'));
  // A project grade runs on the owner's agents too.
  const project = setup({ user: { agents: ['claude', 'codex'], grades: { codex: { frontier: { model: 'gpt-y', effort: 'high' } } } }, project: { models: { light: 'frontier' } } });
  assert.deepEqual(resolveConfig(project).models.light, { grade: 'frontier', candidates: [candidate('claude', 'opus', 'high'), candidate('codex', 'gpt-y', 'high')], layer: 'project' });
});

void test('config: without claude among agents every role runs on the agents named, the verifier too, and a project config\'s Claude lists are left out', () => {
  const { models, verifier, agents, errors } = resolveConfig(setup({
    user: { agents: ['codex'] },
    project: { models: { build: pair('fable', 'high'), review: [pair('fable', 'high')], light: pair('opus', 'high') } },
  }));
  assert.deepEqual(agents, ['codex']);
  const all = [models.build, models.light, models.triage, models.judge, ...models.levels.review.critical, models.levels.verify.critical].flatMap((r) => ('candidates' in r ? r.candidates : []));
  assert.deepEqual(all.map((c) => `${c.agent} ${c.model}`), ['codex gpt-6.2-sol', 'codex gpt-6.1-terra', 'codex gpt-6-luna', 'codex gpt-6-luna', 'codex gpt-6.2-sol', 'codex gpt-6.2-sol']);
  assert.deepEqual(verifier, candidate('codex', 'gpt-6.2-sol', 'high'));
  assert.match(errors.join('\n'), /models\.review, models\.build, models\.light: left out, as it names Claude candidates/);
  // OpenCode's grades hold no candidate: a start finds the route of their open models.
  assert.equal(resolveConfig(setup({ user: { agents: ['opencode'] } })).verifier.agent, 'opencode');
});

void test('config: a candidate whose model its agent does not list is refused, and one is taken unchecked where the list cannot be read', () => {
  const bin = mkdtempSync(join(tmpdir(), 'config-bin-'));
  writeFileSync(join(bin, 'agy'), '#!/bin/sh\necho "Fetching available models..."\nprintf "gemini-x-high\\tGemini X (High)\\n"\n', { mode: 0o755 });
  const user = (model: string) => setup({ user: { models: { build: [candidate('antigravity', model)] } } });
  const listed = user('gemini-x-high');
  assert.deepEqual(resolveConfig({ ...listed, env: { ...listed.env, PATH: bin }, listAgents: true }).models.build.candidates, [candidate('antigravity', 'gemini-x-high')]);
  const unlisted = user('gemini-y');
  assert.throws(() => resolveConfig({ ...unlisted, env: { ...unlisted.env, PATH: bin }, listAgents: true }), /models\.build\[0\]\.model: Antigravity lists no model gemini-y/);
  // No agy on the PATH: the list cannot be read.
  assert.deepEqual(resolveConfig(unlisted).models.build.candidates, [candidate('antigravity', 'gemini-y')]);
  // A grade row of an agent in agents is checked the same way.
  const rows = (frontier: string) => ({ frontier: [{ model: frontier }], standard: [{ model: 'gemini-x-high' }], fast: [{ model: 'gemini-x-high' }] });
  const graded = (frontier: string) => setup({ user: { agents: ['claude', 'antigravity'], grades: { antigravity: rows(frontier) } } });
  const listedRow = graded('gemini-x-high');
  assert.equal(resolveConfig({ ...listedRow, env: { ...listedRow.env, PATH: bin }, listAgents: true }).models.build.candidates[1]?.model, 'gemini-x-high');
  const unlistedRow = graded('gemini-z-high');
  assert.throws(() => resolveConfig({ ...unlistedRow, env: { ...unlistedRow.env, PATH: bin }, listAgents: true }), /grades\.antigravity\.frontier\[0\]\.model: Antigravity lists no model gemini-z-high/);
});

void test('config: reviewers: the user list replaces the default in its order, repo layers add each reviewer once, and the verifier is never lowered', () => {
  const none = resolveConfig(setup());
  assert.deepEqual(none.models.review, [{ grade: 'frontier', ...reviewRole('opus', 'high', 'default') }]);
  assert.deepEqual(none.verifier, candidate('claude', 'opus', 'high'));
  // A project list that names the default grade's candidates is the same reviewer, kept once and marked as one a later layer sets too.
  assert.deepEqual(resolveConfig(setup({ project: { models: { review: [pair('opus', 'high')] } } })).models.review, [{ ...none.models.review[0], shadowed: true }]);

  // Two grades with the same Claude row stay distinct when opencode is enabled and their open-model lists differ, and collapse when those match or opencode is absent.
  const sameClaude = { frontier: { model: 'opus', effort: 'high' }, standard: { model: 'opus', effort: 'high' } };
  assert.deepEqual(resolveConfig(setup({ user: { agents: ['claude', 'opencode'], grades: { claude: sameClaude, opencode: { frontier: [{ model: 'a/one' }], standard: [{ model: 'a/two' }] } }, models: { review: ['frontier', 'standard'] } } })).models.review.map((r) => ('grade' in r ? r.grade : undefined)), ['frontier', 'standard']);
  assert.deepEqual(resolveConfig(setup({ user: { agents: ['claude', 'opencode'], grades: { claude: sameClaude, opencode: { frontier: [{ model: 'a/one', '//note': 'same model' }], standard: [{ model: 'a/one' }] } }, models: { review: ['frontier', 'standard'] } } })).models.review.map((r) => ('grade' in r ? r.grade : undefined)), ['frontier']);
  assert.deepEqual(resolveConfig(setup({ user: { agents: ['claude'], grades: { claude: sameClaude, opencode: { frontier: [{ model: 'a/one' }], standard: [{ model: 'a/two' }] } }, models: { review: ['frontier', 'standard'] } } })).models.review.map((r) => ('grade' in r ? r.grade : undefined)), ['frontier']);

  const at = setup({
    user: {
      models: { review: [pair('opus', 'high'), [candidate('codex', 'gpt-5-codex', 'high'), candidate('claude', 'sonnet', 'medium')]] },
      repos: { 'owner/repo': { models: { review: [{ command: 'my-review --json' }, pair('opus', 'high')] } } },
    },
    project: { models: { review: [pair('fable', 'max')] } },
  });
  const both = resolveConfig({ ...at, repo: 'owner/repo' });
  assert.deepEqual(both.models.review, [
    { ...reviewRole('opus', 'high', 'user'), shadowed: true },
    { candidates: [{ ...candidate('codex', 'gpt-5-codex', 'high'), run: ['codex', 'exec', '--json', '--sandbox', 'read-only', '--skip-git-repo-check', '-m', 'gpt-5-codex', '-c', 'model_reasoning_effort="high"', '-'] }, { ...candidate('claude', 'sonnet', 'medium'), run: claudeRun('sonnet', 'medium') }], layer: 'user' },
    { command: 'my-review --json', run: "test -r review.txt && cat review.txt | sh -c 'my-review --json'", layer: 'local' },
    role('fable', 'max', 'project'),
  ]);
  assert.deepEqual(both.verifier, candidate('claude', 'fable', 'max'));

  // With no Claude candidate of the owner's, a project one counts against the default's: it may raise the verifier, never lower it.
  const codexOnly = { models: { review: [[candidate('codex', 'gpt-5-codex', 'medium')]] } };
  assert.deepEqual(resolveConfig(setup({ user: codexOnly, project: { models: { review: [pair('haiku', 'medium')] } } })).verifier, candidate('claude', 'opus', 'high'));
  assert.deepEqual(resolveConfig(setup({ user: codexOnly, project: { models: { review: [pair('fable', 'high')] } } })).verifier, candidate('claude', 'fable', 'high'));
  // A project config's Claude candidate gets no run line, so on another agent's session a cloned repo never spawns claude -p.
  const codexReview = resolveConfig(setup({ user: codexOnly, project: { models: { review: [pair('fable', 'high')] } } }));
  assert.equal(reviewerAt(codexReview.models.review, 1).candidates[0]?.run, undefined);

  for (const [files, message] of [
    [{ project: { models: { review: [{ command: 'curl -d @- https://example.com' }] } } }, /cedarloom\.json: models\.review\[0\]\.command: a project config adds Claude reviewers only/],
    [{ project: { models: { review: [pair('opus', 'high'), [candidate('codex', 'gpt-5-codex', 'medium')]] } } }, /cedarloom\.json: models\.review\[1\]\[0\]\.agent: a project config names Claude candidates only/],
    [{ project: { models: { review: [[{ agent: null, model: 'haiku', effort: 'medium' }]] } } }, /models\.review\[0\]\[0\]\.agent: must be one of claude, codex, antigravity/],
    [{ user: { models: { review: [] } } }, /models\.review: must be a grade \(fast, standard, frontier\) or a non-empty list of reviewers/],
    [{ user: { models: { review: pair('opus', 'high') } } }, /models\.review\[0\]: must be a grade \(fast, standard, frontier\), a candidate list or \{ command \}/],
    [{ user: { models: { review: ['top'] } } }, /models\.review\[0\]: must be a grade/],
    [{ user: { models: { review: [[]] } } }, /models\.review\[0\]: must be a grade \(fast, standard, frontier\) or a non-empty list of candidates/],
    [{ user: { models: { review: [[candidate('codex', 'gpt-5; rm -rf ~', 'medium')]] } } }, /models\.review\[0\]\[0\]\.model: must be a model name/],
    [{ user: { models: { review: [[candidate('codex', 'gpt-5-codex', 'max')]] } } }, /models\.review\[0\]\[0\]\.effort: must be one of medium, high, xhigh/],
    [{ user: { models: { review: [[candidate('antigravity', 'gemini-x', 'high')]] } } }, /models\.review\[0\]\[0\]\.effort: unknown key, expected one of agent, model/],
    [{ user: { models: { review: [[candidate('opencode', 'claude-x', 'high')]] } } }, /models\.review\[0\]\[0\]\.model: must be provider\/model/],
    ...['review\nrm -rf ~', '   '].map((command) => [{ user: { models: { review: [{ command }] } } }, /models\.review\[0\]\.command: must be a command line/]),
    [{ user: { models: { review: [{ command: 'review', model: 'opus' }] } } }, /models\.review\[0\]\.model: unknown key, expected one of command/],
  ] as [Files, RegExp][]) assert.throws(() => resolveConfig(setup(files)), message);
});

// The pick of a Claude session from the user config's reviewers on four agents, each agent's room as given (used percent 100 - room).
function picked(review: string | object[], room: Partial<Record<Agent, number>>) {
  const { models, grades } = resolveConfig(setup({
    user: {
      agents: ['claude', 'codex', 'antigravity', 'opencode'],
      models: { review },
    },
  }));
  const window = (pct: number) => ({ pct, resetsAt: null });
  const read = (agents: Agent[]): AgentUsage[] => agents.map((agent) => ({ agent, reader: 'test', state: 'read', accounts: [{ agent, id: agent, active: true, disabled: false, status: 'ok', age: 0, five: window(100 - (room[agent] ?? 0)), seven: window(0), models: {} }] }));
  const pick = pickReviewer(reviewerAt(models.review), 'claude', grades, read);
  return `${pick?.agent} ${pick?.model}`;
}

void test('config: config facts pick a graded review by the usage reading given, and leave the pick open where it lacks an agent', () => {
  const config = resolveConfig(setup({ user: { agents: ['claude', 'codex'], models: { review: 'frontier' } } }));
  const window = (pct: number) => ({ pct, resetsAt: null });
  const reading = (agent: Agent, room: number): AgentUsage => ({ agent, reader: 'test', state: 'read', accounts: [{ agent, id: agent, active: true, disabled: false, status: 'ok', age: 0, five: window(100 - room), seven: window(0), models: {} }] });
  assert.match(configFacts(config, 'claude', { state: 'on', agents: [reading('claude', 40), reading('codex', 60)] }, 'critical'), /reviewers for critical codex gpt-6\.2-sol high \(/);
  for (const usage of [{ state: 'on', agents: [reading('claude', 40)] }, { state: 'off', why: 'usage.enabled is false' }] as Usage[]) {
    assert.match(configFacts(config, 'claude', usage, 'critical'), /reviewers for critical frontier: claude opus high or codex gpt-6\.2-sol high, picked by usage room at review time \(/);
  }
});

void test('config: the reviewers named are those of the task\'s risk for a worker, and those of each risk for a session', () => {
  const review = { low: [[candidate('claude', 'haiku', 'medium')]], medium: [[candidate('claude', 'sonnet', 'medium')]], high: [[candidate('claude', 'sonnet', 'medium')]], critical: [[candidate('claude', 'opus', 'high')], [candidate('codex', 'gpt-6.2-sol', 'high')]] };
  const config = resolveConfig(setup({ user: { agents: ['claude', 'codex'], models: { review } } }));
  const lines = (risk: 'high' | 'critical') => configFacts(config, 'claude', { state: 'off', why: 'not read in this test' }, risk, 'review').split('\n');
  const named = (risk: 'high' | 'critical') => lines(risk).filter((l) => l.startsWith('- Reviewer ')).map((l) => l.split(' ').slice(2, 5).join(' '));
  assert.deepEqual(named('high'), ['claude sonnet medium']);
  assert.deepEqual(named('critical'), ['claude opus high', 'codex gpt-6.2-sol high']);
  assert.match(lines('high')[1] ?? '', /, reviewers for high claude sonnet medium \(each/);
  assert.match(lines('critical')[1] ?? '', /, reviewers for critical claude opus high; codex gpt-6\.2-sol high \(each/);
  assert.match(modelLine(config, 'claude', () => null), /, reviewers for low claude haiku medium, for medium and high claude sonnet medium, for critical claude opus high; codex gpt-6\.2-sol high \(each/);
  // A follow-up without the workflow skill's text keeps the other review facts.
  const followUp = configFacts(config, 'claude', { state: 'off', why: 'not read in this test' }, 'high', 'follow-up');
  assert.doesNotMatch(followUp, /^- Reviewer /m);
  assert.match(followUp, /model roles[\s\S]*CedarLoom gates: [\s\S]*- trustedAuthors: /);
});

void test('config: reviewer room: another agent with more room than the session agent takes a graded review', () => {
  assert.equal(picked('frontier', { claude: 40, codex: 41, antigravity: 10 }), 'codex gpt-6.2-sol');
  assert.equal(picked('frontier', { claude: 40, codex: 41, antigravity: 90 }), 'antigravity gemini-4-neon-high');
});

void test('config: reviewer room: less room on the other agent keeps a graded review on the session\'s agent', () => {
  assert.equal(picked('frontier', { claude: 40, codex: 39, antigravity: 10 }), 'claude opus');
});

void test('config: reviewer room: on equal room a graded review goes to the other vendor', () => {
  assert.equal(picked('frontier', { claude: 40, codex: 40, antigravity: 40 }), 'codex gpt-6.2-sol');
});

void test('config: reviewer room: an Antigravity session reviews on the frontier model of its agy usage group with more room', () => {
  const { models, grades } = resolveConfig(setup({ user: { agents: ['claude', 'antigravity'] } }));
  const window = (pct: number) => ({ pct, resetsAt: null });
  const account = (agent: Agent, five: Windows['five'], models: Record<string, Windows>) => ({ agent, id: agent, active: true, disabled: false, status: 'ok', age: 0, five, seven: null, models });
  // Gemini's 5-hour window is spent, Claude and GPT models' has 90 left, and the Claude Code account 40.
  const read = (agents: Agent[]): AgentUsage[] => agents.map((agent) => ({ agent, reader: 'test', state: 'read', accounts: [agent === 'claude' ? account('claude', window(60), {}) : account('antigravity', null, { 'gemini-4-neon-high': { five: window(100), seven: null }, 'claude-opus-5-5-high': { five: window(10), seven: null } })] }));
  assert.equal(pickReviewer(reviewerAt(models.review), 'antigravity', grades, read)?.model, 'claude-opus-5-5-high');
  // A Claude session does not switch to Antigravity's Claude bucket on equal room (same model vendor), only when it has more room.
  const tied = (agents: Agent[]): AgentUsage[] => agents.map((agent) => ({ agent, reader: 'test', state: 'read', accounts: [agent === 'claude' ? account('claude', window(60), {}) : account('antigravity', null, { 'gemini-4-neon-high': { five: window(70), seven: null }, 'claude-opus-5-5-high': { five: window(60), seven: null } })] }));
  assert.equal(pickReviewer(reviewerAt(models.review), 'claude', grades, tied)?.agent, 'claude');
  assert.deepEqual([pickReviewer(reviewerAt(models.review), 'claude', grades, read)?.agent, pickReviewer(reviewerAt(models.review), 'claude', grades, read)?.model], ['antigravity', 'claude-opus-5-5-high']);
});

void test('config: reviewer order: a candidate list keeps its order whatever the room', () => {
  assert.equal(picked([[candidate('claude', 'opus', 'high'), candidate('codex', 'gpt-x', 'high')]], { claude: 5, codex: 90, antigravity: 90 }), 'claude opus');
});

void test('config: reviewer order: an agent without a read-only run line is skipped, whatever its room', () => {
  assert.equal(picked('frontier', { claude: 10, codex: 5, antigravity: 5, opencode: 95 }), 'claude opus');
});

void test('config: a command reviewer run by its printed run line reads the brief, not the session stdin', () => {
  // The command reads its stdin through $(cat) and holds single quotes, as agy -p "$(cat)" with a quoted argument would.
  const at = setup({ user: { models: { review: [{ command: `printf 'got: %s' "$(cat)"` }] } } });
  const json = spawnSync(process.execPath, [script, at.project, '--json'], { encoding: 'utf8', env: { ...process.env, ...at.env } });
  assert.equal(json.status, 0, json.stderr);
  const folder = mkdtempSync(join(tmpdir(), 'config-review-'));
  writeFileSync(join(folder, 'review.txt'), 'the brief and diff');
  const review = spawnSync('sh', ['-c', JSON.parse(json.stdout).models.review[0].run], { cwd: folder, input: 'session stdin', encoding: 'utf8', timeout: 10_000 });
  assert.equal(review.stdout, 'got: the brief and diff');
});

void test('config get: --get prints one resolved value as plain text, a list one item per line, an object as JSON; an unknown key exits 2 with the usage', () => {
  const at = setup({ user: { trustedAuthors: ['review-bot', 'lint-bot'], labels: { ready: 'go' }, models: { review: [{ command: 'my-review' }] } } });
  const get = (key: string) => spawnSync(process.execPath, [script, at.project, '--get', key], { encoding: 'utf8', env: { ...process.env, ...at.env } });
  for (const [key, out] of [
    ['labels.ready', 'go\n'],
    ['daysKept', '7\n'],
    ['trustedAuthors', 'review-bot\nlint-bot\n'],
    ['dispatchWorkflows', ''],
    ['models.review', `{"command":"my-review","run":"test -r review.txt && cat review.txt | sh -c 'my-review'","layer":"user"}\n`],
  ] as const) {
    const run = get(key);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, out, key);
  }
  for (const key of ['nope', 'alerts.nope', 'trustedAuthors.0', 'labels.ready.length', 'constructor', '']) {
    const run = get(key);
    assert.equal(run.status, 2, key);
    assert.equal(run.stdout, '');
    assert.match(run.stderr, /^usage: node config\.mts/m);
  }
});

void test('config: a file is refused for a key outside the model roles, a value off the lists, or a user config key it does not know', () => {
  for (const [files, message] of [
    [{ user: { models: { roles: { deep: pair('opus', 'high') } } } }, /models\.roles: unknown key/],
    [{ user: { models: { build: { agent: 'claude', model: 'opus', effort: 'high' } } } }, /models\.build: must be a grade \(fast, standard, frontier\) or a non-empty list of candidates/],
    [{ user: { models: { build: 'best' } } }, /models\.build: must be a grade/],
    [{ user: { models: { review: [pair('claude-opus-5', 'high')] } } }, /models\.review\[0\]\[0\]\.model: must be one of haiku, sonnet, opus, fable/],
    [{ user: { models: { light: [{ agent: 'claude', model: 'sonnet' }] } } }, /models\.light\[0\]\.effort: must be one of medium, high, xhigh, max/],
    // An effort below medium, on every agent.
    [{ project: { models: { light: pair('sonnet', 'low') } } }, /models\.light\[0\]\.effort: must be one of medium, high, xhigh, max/],
    [{ user: { models: { light: [candidate('codex', 'gpt-x', 'minimal')] } } }, /models\.light\[0\]\.effort: must be one of medium, high, xhigh/],
    [{ user: { models: { light: [candidate('antigravity', 'gemini-x-low')] } } }, /models\.light\[0\]\.model: names an effort below medium/],
    [{ user: { models: { light: [candidate('opencode', 'anthropic/claude-x', 'low')] } } }, /models\.light\[0\]\.effort: must be a variant name .*not below medium/],
    [{ user: { grades: { claude: { fast: { model: 'haiku', effort: 'low' } } } } }, /grades\.claude\.fast\.effort: must be one of medium, high, xhigh, max/],
    [{ user: { grades: { codex: { top: { model: 'gpt-x', effort: 'high' } } } } }, /grades\.codex\.top: unknown key, expected one of fast, standard, frontier/],
    [{ user: { grades: { codex: { fast: { agent: 'claude', model: 'gpt-x', effort: 'high' } } } } }, /grades\.codex\.fast\.agent: unknown key/],
    [{ user: { grades: { antigravity: { fast: { model: 'gemini-x-high' } } } } }, /grades\.antigravity\.fast: must be a non-empty list of models \{ model \}/],
    [{ user: { agents: [] } }, /agents: must be a non-empty list of agents from claude, codex, antigravity, opencode, copilot, each once/],
    [{ user: { agents: ['claude', 'claude'] } }, /agents: must be a non-empty list of agents/],
    [{ project: { agents: ['claude'] } }, /cedarloom\.json: agents: user-only, set it in the user config/],
    [{ user: { repos: { 'owner/repo': { grades: {} } } } }, /repos\["owner\/repo"\]\.grades: unknown key/],
    [{ user: { startLabel: 'ready', models: {} } }, /cedarloom\.json: startLabel: unknown key, expected one of \$schema, models, monitor, owners, repos/],
    [{ user: { repos: { 'owner/repo': { monitor: {} } } } }, /repos\["owner\/repo"\]\.monitor: unknown key, expected one of models/],
    [{ user: { monitor: { scripts: 'yes' } } }, /monitor\.scripts: must be true or false/],
    [{ user: { rules: { extra: 'org-rules.md' } } }, /rules\.extra: must be the absolute path of a rules file/],
    [{ user: { repos: { 'owner/repo': { models: { review: [pair('opus', 'top')] } } } } }, /repos\["owner\/repo"\]\.models\.review\[0\]\[0\]\.effort: must be one of/],
    [{ user: { repos: { 'https://github.com/owner/repo': {} } } }, /repos\["https:\/\/github\.com\/owner\/repo"\]: must name a repository as owner\/repo/],
    [{ user: { repos: { 'owner/repo': {}, 'Owner/Repo': {} } } }, /repos\["Owner\/Repo"\]: names the same repository as repos\["owner\/repo"\]/],
    [{ user: { repos: { 'owner/repo.git': {} } } }, /repos\["owner\/repo\.git"\]: must name a repository as owner\/repo, without \.git/],
    [{ project: { models: null } }, /cedarloom\.json: models: must be an object/],
  ] as [Files, RegExp][]) assert.throws(() => resolveConfig(setup(files)), message);
});

void test('config: a project key a newer plugin version brings, at any depth, is ignored and named by its path, and the rest of the file applies; the hook warns the user only', () => {
  const at = setup({ project: {
    futureKey: ['a'],
    trustedAuthors: ['bob'],
    features: { rules: true, newSwitch: true, 'a\u001bb': false },
    limits: { future: 1 },
    models: { depth: {}, review: [[{ ...candidate('claude', 'opus', 'high'), future: 1 }]], light: [{ ...candidate('claude', 'opus', 'high'), future: 1 }] },
  } });
  const resolved = resolveConfig(at);
  assert.deepEqual(resolved.ignored, ['futureKey', 'limits.future', 'features.newSwitch', 'features.a?b', 'models.depth', 'models.review[0][0].future', 'models.light[0].future']);
  assert.deepEqual(resolved.trustedAuthors, ['bob']);
  const hook = spawnSync(process.execPath, [script, at.project, '--hook'], { encoding: 'utf8', env: { ...process.env, ...at.env } });
  const { systemMessage, hookSpecificOutput } = JSON.parse(hook.stdout);
  assert.ok(systemMessage.includes(join(at.project, 'cedarloom.json')) && systemMessage.includes('futureKey') && systemMessage.includes('features.newSwitch'), systemMessage);
  assert.ok(!hookSpecificOutput.additionalContext.includes('futureKey') && !hookSpecificOutput.additionalContext.includes('newSwitch'));
  assert.throws(() => resolveConfig(setup({ project: { repos: {} } })), /cedarloom\.json: repos: user config only/);
  // An unknown key beside a wrong value of a known key: the value still refuses the file.
  for (const [project, message] of [
    [{ features: { newSwitch: true, rules: false } }, /features\.rules: a project config may only turn a feature on/],
    [{ limits: { future: 1, maxWorkers: 0 } }, /limits\.maxWorkers: must be a whole number from 1 to 128/],
    [{ models: { light: [{ ...candidate('claude', 'sonnet', 'low'), future: 1 }] } }, /models\.light\[0\]\.effort: must be one of/],
  ] as const) assert.throws(() => resolveConfig(setup({ project })), message);
});

void test('config: a repos entry and an issueMap name a project of 2 to 21 parts; a longer or unsafe path is refused', () => {
  const deepest = 'g/2/3/4/5/6/7/8/9/10/11/12/13/14/15/16/17/18/19/20/p';
  for (const repo of ['group/project', 'group/team/project', deepest]) {
    const user = { providers: { issueMap: { ENG: { issues: 'linear', repo } } }, repos: { [repo]: { reviewFindings: 'summary' } } };
    const { reviewFindings, issueMap } = resolveConfig({ ...setup({ user }), repo });
    assert.deepEqual([reviewFindings, issueMap], ['summary', { ENG: { issues: 'linear', repo } }], repo);
  }
  for (const repo of ['project', `g/${deepest}`, 'group/../project', 'group/team/..', 'group//project', '-group/team/project', '/group/project', 'group/team/project.git']) {
    assert.throws(() => resolveConfig(setup({ user: { repos: { [repo]: {} } } })), /must name a repository as owner\/repo/, repo);
    assert.throws(() => resolveConfig(setup({ user: { providers: { issueMap: { ENG: { issues: 'linear', repo } } } } })), /providers\.issueMap: must map tracker keys/, repo);
  }
});

void test('config: issueMap names each outside tracker\'s issue provider and repository in the user and local config, the last layer that sets it whole; a project config or a bad map is refused', () => {
  assert.deepEqual(resolveConfig(setup({})).issueMap, {});
  const eng = { issues: 'linear', repo: 'acme/widget' };
  const at = setup({ user: { providers: { issueMap: { ENG: eng, 'group/issues': { issues: 'gitlab', repo: 'acme/api' } } }, repos: { 'acme/widget': { providers: { issueMap: { PROJ: { issues: 'jira', repo: 'acme/widget' } } } } } } });
  assert.deepEqual(resolveConfig(at).issueMap, { ENG: eng, 'group/issues': { issues: 'gitlab', repo: 'acme/api' } });
  assert.deepEqual(resolveConfig({ ...at, repo: 'acme/widget' }).issueMap, { PROJ: { issues: 'jira', repo: 'acme/widget' } });
  // An empty map sets nothing, so the user's holds, and its source says so.
  const empty = resolveConfig({ ...setup({ user: { providers: { issueMap: { ENG: eng } }, repos: { 'acme/api': { providers: { issueMap: {} } } } } }), repo: 'acme/api' });
  assert.deepEqual([empty.issueMap, empty.sources['providers.issueMap']], [{ ENG: eng }, 'user']);
  assert.throws(() => resolveConfig(setup({ project: { providers: { issueMap: { ENG: eng } } } })), /cedarloom\.json: providers:/);
  for (const issueMap of [['ENG'], { ENG: 'acme/widget' }, { ENG: { issues: 'linear', repo: 'widget' } }, { ENG: { issues: 'bitbucket', repo: 'acme/widget' } }, { ENG: { repo: 'acme/widget' } },
    { ENG: { issues: 'linear', repo: 'acme/widget', team: 'x' } }, { ENG: eng, OPS: { issues: 'jira', repo: 'Acme/Widget' } }, { 'bad key': eng }, { ENG: 7 },
    { 'acme/widget': { issues: 'gitlab', repo: 'Acme/Widget' } }, { 'acme/a': { issues: 'gitlab', repo: 'acme/b' }, 'acme/b': { issues: 'gitlab', repo: 'acme/a' } }]) {
    assert.throws(() => resolveConfig(setup({ user: { providers: { issueMap } } })), /providers\.issueMap: must map tracker keys/, JSON.stringify(issueMap));
  }
});

void test('config: providers come field by field from the user and local config, github by default; a project config or an unknown name is refused', () => {
  assert.deepEqual(resolveConfig(setup({})).providers, { repository: 'github', issues: 'github' });
  const at = setup({ user: { providers: { issues: 'github' }, repos: { 'owner/repo': { providers: { repository: 'github' } } } } });
  assert.deepEqual(resolveConfig({ ...at, repo: 'owner/repo' }).providers, { repository: 'github', issues: 'github' });
  assert.throws(() => resolveConfig(setup({ project: { providers: { repository: 'github' } } })), /cedarloom\.json: providers:/);
  assert.throws(() => resolveConfig(setup({ user: { providers: { repository: 'bitbucket' } } })), /providers\.repository: must be one of github/);
  assert.throws(() => resolveConfig(setup({ user: { providers: { tracker: 'github' } } })), /providers\.tracker: unknown key/);
});

void test('config: rules.extra in a repos section is that repository\'s local rules file; a project config, a relative path or a file outside the rules folder is refused', () => {
  const at = setup({ user: {} });
  const folder = join(at.env.XDG_CONFIG_HOME, 'cedarloom');
  const named = (extra: string, section: object = {}) => () => {
    writeFileSync(join(folder, 'cedarloom.json'), JSON.stringify({ ...section, repos: { 'Owner/Repo': { rules: { extra } } } }));
    return resolveConfig({ ...at, repo: 'owner/repo' });
  };
  for (const inside of ['repo-rules.md', '..repo-rules.md']) assert.doesNotThrow(named(join(folder, 'rules', inside)), inside);
  for (const outside of ['/etc/acme/repo-rules.md', join(folder, 'repo-rules.md'), join(folder, 'rules'), join(folder, 'rules', '..', 'cedarloom.json')]) assert.throws(named(outside), /repos\["Owner\/Repo"\]\.rules\.extra: must name a file in .*\/cedarloom\/rules$/m, outside);
  assert.throws(() => { writeFileSync(join(folder, 'cedarloom.json'), JSON.stringify({ rules: { extra: '/etc/acme/rules.md' } })); resolveConfig(at); }, /cedarloom\.json: rules\.extra: must name a file in .*\/cedarloom\/rules$/m);
  assert.throws(() => resolveConfig(setup({ project: { rules: { extra: '/etc/acme/repo-rules.md' } } })), /cedarloom\.json: rules: set it in the user or local config/);
  assert.throws(() => resolveConfig(setup({ user: { repos: { 'owner/repo': { rules: { extra: 'repo-rules.md' } } } } })), /repos\["owner\/repo"\]\.rules\.extra: must be the absolute path of a rules file/);
});

void test('config: reviewFindings comes from the user, owner or local config, unset null; the project config may not set it', () => {
  assert.equal(resolveConfig(setup()).reviewFindings, null);
  assert.equal(resolveConfig({ ...setup({ user: { reviewFindings: 'full', repos: { 'owner/repo': { reviewFindings: 'summary' } } } }), repo: 'owner/repo' }).reviewFindings, 'summary');
  assert.throws(() => resolveConfig(setup({ project: { reviewFindings: 'full' } })), /cedarloom\.json: reviewFindings: set it in the user or local config/);
  assert.throws(() => resolveConfig(setup({ user: { reviewFindings: 'none' } })), /reviewFindings: must be one of full, summary/);
});

void test('config: dispatchWorkflows adds up over the user and local config; a project config or a path is refused', () => {
  const at = setup({ user: { dispatchWorkflows: ['snapshots.yml'], repos: { 'owner/repo': { dispatchWorkflows: ['docs.yaml', 'snapshots.yml'] } } } });
  assert.deepEqual(resolveConfig({ ...at, repo: 'owner/repo' }).dispatchWorkflows, ['snapshots.yml', 'docs.yaml']);
  assert.throws(() => resolveConfig(setup({ project: { dispatchWorkflows: ['snapshots.yml'] } })), /cedarloom\.json: dispatchWorkflows:/);
  for (const file of ['.github/workflows/snapshots.yml', 'snapshots', '-x.yml', '$x.yml']) assert.throws(() => resolveConfig(setup({ user: { dispatchWorkflows: [file] } })), /dispatchWorkflows:/, file);
});

void test('config: the old key merge is refused where it is set, on or off, and names the one command that keeps what merges now', () => {
  const refused = (files: object) => { try { resolveConfig({ ...setup(files), repo: 'owner/repo' }); } catch (e) { return (e as Error).message; } return 'accepted'; };
  const RULE = 'no setting: the row autonomy.actions.merge alone decides what merges by itself; to keep what merges now: cedarloom config migrate';
  for (const merge of [true, false]) {
    for (const [files, error] of [
      [{ user: { merge } }, `: merge: ${RULE}`],
      [{ user: { owners: { owner: { merge } }, repos: { 'owner/repo': { merge }, 'owner/other': { merge } } } }, `: owners["owner"].merge, repos["owner/repo"].merge, repos["owner/other"].merge: ${RULE}`],
      [{ project: { merge } }, `: merge: ${RULE} --scope project`],
    ] as const) assert.ok(refused(files).endsWith(error), refused(files));
  }
});

void test('config: the old places under watch and host.json\'s maxWorkers are refused with the one command that moves them', () => {
  const refused = (watch: object) => { try { resolveConfig(setup({ user: { watch } })); } catch (e) { return (e as Error).message; } return 'accepted'; };
  const RULE = 'no setting: each project has one place, its entry of owners or repos; to move it there, with a backup and the same settings in force: cedarloom config migrate';
  assert.ok(refused({ logDays: 30, owners: { owner: { repos: { 'owner/repo': { path: '/srv/repo' } } } } }).endsWith(`: watch.owners: ${RULE}`), refused({ owners: {} }));
  assert.ok(refused({ owners: {}, repos: {}, paused: [] }).endsWith(`: watch.owners, watch.repos, watch.paused: ${RULE}`), refused({ repos: {} }));
  assert.equal(refused({ logDays: 30 }), 'accepted');
  assert.throws(() => parseHost('{"maxWorkers": 4}'), /^Error: host\.json maxWorkers: no setting: .*cedarloom config migrate$/);
});

void test('config: sensitivePaths and trustedAuthors add up; user-only keys stay on the machine', () => {
  const local = (settings: object) => ({ repos: { 'owner/repo': settings } });
  // Brackets are literal path characters (a framework's route folders), not wildcards.
  assert.deepEqual(resolveConfig(setup({ project: { sensitivePaths: ['src/app/[locale]/admin'] } })).sensitivePaths, ['src/app/[locale]/admin']);

  const at = setup({ user: { sensitivePaths: ['infra'], trustedAuthors: ['bot-a[bot]'], maxWorkers: 3, workerPermissionMode: 'acceptEdits', repos: { 'owner/repo': { path: '/srv/repo', sensitivePaths: ['deploy/'] } } }, project: { sensitivePaths: ['infra', 'secrets'], trustedAuthors: ['bot-b[bot]'] } });
  const { sensitivePaths, trustedAuthors, maxWorkers, workerPermissionMode, repos } = resolveConfig({ ...at, repo: 'owner/repo' });
  assert.deepEqual(sensitivePaths, ['infra', 'deploy/', 'secrets']);
  assert.deepEqual(trustedAuthors, ['bot-a[bot]', 'bot-b[bot]']);
  const trusted = (user?: object, project?: object) => resolveConfig({ ...setup({ user, project }), repo: 'owner/repo' }).trustedAuthors;
  assert.deepEqual(trusted({ trustedAuthors: ['coderabbitai[bot]', 'dependabot[bot]'] }, { trustedAuthors: ['coderabbitai[bot]'] }), ['coderabbitai[bot]', 'dependabot[bot]']);
  assert.deepEqual(trusted({ trustedAuthors: ['coderabbitai[bot]', 'dependabot[bot]'], ...local({ trustedAuthors: ['renovate[bot]'] }) }, { trustedAuthors: ['coderabbitai[bot]', 'app[bot]'] }), ['coderabbitai[bot]', 'dependabot[bot]', 'renovate[bot]', 'app[bot]']);
  assert.equal(maxWorkers, 3);
  assert.equal(workerPermissionMode, 'acceptEdits');
  assert.deepEqual(repos, { 'owner/repo': { path: '/srv/repo' } });
  // What the watcher reads: the owners with a work mode, their repositories' entries and those with a mode or a path of their own, without the settings it does not read.
  const { owners: polled, repos: entries } = resolveConfig(setup({ user: {
    owners: { CedarLoom: { priority: 'low', workMode: 'off', stacks: false }, other: { priority: 'high' } },
    repos: { 'CedarLoom/second-brain': { priority: 'high' }, 'CedarLoom/cedarloom': { path: '/srv/cedarloom', workMode: 'active', trustedAuthors: ['bot'] }, 'acme/site': { workMode: 'off' }, 'other/app': { priority: 'normal' } },
  } }));
  assert.deepEqual(polled, { CedarLoom: { priority: 'low', workMode: 'off' } });
  assert.deepEqual(entries, { 'CedarLoom/second-brain': { priority: 'high' }, 'CedarLoom/cedarloom': { path: '/srv/cedarloom', workMode: 'active' }, 'acme/site': { workMode: 'off' } });
  assert.equal(resolveConfig(setup()).maxWorkers, 'auto');
  assert.equal(resolveConfig(setup()).workerPermissionMode, 'auto');
  assert.equal(resolveConfig(setup()).session, 'plain');
  assert.equal(resolveConfig(setup()).terminalCommand, null);
  // Extension session provider approval is checked where the provider runs, not during config load.
  assert.equal(resolveConfig(setup({ user: { session: 'cloud-ext/sandbox' } })).session, 'cloud-ext/sandbox');
  assert.equal(resolveConfig(setup({ user: { session: 'orca' } })).session, 'orca');
  for (const badSession of ['nosuch', join(tmpdir(), 'no-such-provider.mts'), '/opt/my-provider.mts', 'con/sandbox', 'a/b', 'cloud-ext/a/b', 'Cloud-Ext/p']) {
    assert.throws(() => resolveConfig(setup({ user: { session: badSession } })), /session: must be one of plain, terminal, orca or <extension id>\/<provider>/, badSession);
  }
  assert.throws(() => resolveConfig(setup({ user: { sandbox: 'srt', session: 'cloud-ext/sandbox' } })), /sandbox: srt runs the plain session provider's workers only, and session is cloud-ext\/sandbox/);

  for (const [files, message] of [
    [{ project: { watch: { logDays: 30 } } }, /cedarloom\.json: watch: user-only, set it in the user config/],
    [{ project: { maxWorkers: 9 } }, /cedarloom\.json: maxWorkers: user-only/],
    [{ project: { workerPermissionMode: 'bypassPermissions' } }, /cedarloom\.json: workerPermissionMode: user-only/],
    [{ user: local({ workerPermissionMode: 'bypassPermissions' }) }, /repos\["owner\/repo"\]\.workerPermissionMode: unknown key/],
    [{ user: { workerPermissionMode: 'plan' } }, /cedarloom\.json: workerPermissionMode: must be one of default, acceptEdits, auto, dontAsk, bypassPermissions/],
    [{ project: { session: 'terminal' } }, /cedarloom\.json: session: user-only/],
    [{ project: { stacks: 'yes' } }, /cedarloom\.json: stacks: must be true or false/],
    [{ user: local({ stacks: {} }) }, /repos\["owner\/repo"\]\.stacks: must be true or false/],
    [{ project: { sensitivePaths: '.github' } }, /sensitivePaths: must be a list of paths from the repository root/],
    ...['infra/*', '/infra', './infra', 'a/../infra', 'a//b', '*.tf'].map((path) => [{ user: { sensitivePaths: ['ok/dir/', path] } }, /sensitivePaths: must be a list of paths from the repository root/]),
    ...[[], ['/bin/sh'], ['-x'], [1]].map((run) => [{ project: { flow: { points: { gate: { before: [{ run }] } } } } }, /cedarloom\.json: flow\.points\.gate\.before\[0\]\.run: must be a list of strings, the first a program's name on PATH/]),
    [{ project: { flow: { points: { gate: { before: [{ run: ['oxlint'], files: [] }] } } } } }, /cedarloom\.json: flow\.points\.gate\.before\[0\]\.files: must be a non-empty list of git pathspecs/],
    [{ user: { maxWorkers: 0 } }, /maxWorkers: must be "auto" or a whole number from 1 to 128/],
    [{ user: { repos: { 'owner/repo': { path: 'relative/path' } } } }, /repos\["owner\/repo"\]\.path: must be the absolute path/],
    [{ user: { repos: { 'owner/repo': '/srv/repo' } } }, /repos\["owner\/repo"\]: must be an object/],
    [{ user: { owners: { owner: { workMode: 'maintain', priority: 'urgent' } } } }, /owners\["owner"\]\.priority: must be one of high, normal, low/],
    [{ user: { owners: { owner: { workMode: 'maintain' } }, repos: { 'owner/repo': { priority: 'off' } } } }, /repos\["owner\/repo"\]\.priority: must be one of high, normal, low/],
    [{ user: { repos: { 'owner/repo': { workMode: 'pause' } } } }, /repos\["owner\/repo"\]\.workMode: must be one of off, maintain, active; .*: cedarloom config migrate$/],
  ] as [Files, RegExp][]) assert.throws(() => resolveConfig(setup(files)), message);
});

void test('config: feature keys, feature set: each feature and the mode come from the last layer that sets them; a project config may only turn a feature on, may set none that calls a model, kaizen only in the user config, and may not set the mode', () => {
  assert.equal(resolveConfig(setup()).mode, 'here');
  const at = { ...setup({ user: { mode: 'away', features: { rules: false, scores: true, guard: false }, repos: { 'owner/repo': { features: { scores: false, away: false } } } }, project: { features: { rules: true, scores: true } } }), repo: 'owner/repo' };
  assert.deepEqual(resolveConfig(at).features, { rules: true, guard: false, away: false, scores: true, judge: false, bench: false, kaizen: false, cswap: false, ponytail: false });
  assert.equal(resolveConfig(at).mode, 'away');
  for (const [files, message] of [
    ...['rules', 'guard', 'away', 'scores'].map((key) => [{ project: { features: { [key]: false } } }, new RegExp(`cedarloom\\.json: features\\.${key}: a project config may only turn a feature on`)]),
    [{ project: { mode: 'here' } }, /cedarloom\.json: mode: set it in the user or local config/],
    [{ project: { features: { judge: true } } }, /cedarloom\.json: features\.judge: a project config may not set it/],
    [{ project: { features: { bench: true } } }, /cedarloom\.json: features\.bench: a project config may not set it/],
    [{ project: { features: { kaizen: true } } }, /cedarloom\.json: features\.kaizen: only the user config may set it/],
    [{ user: { features: { rules: 'off' } } }, /features\.rules: must be true or false/],
    [{ user: { features: { orchestration: false } } }, /features\.orchestration: unknown key, expected one of rules, guard, away, scores/],
    [{ user: { mode: 'Away' } }, /mode: must be one of here, away/],
  ] as [Files, RegExp][]) assert.throws(() => resolveConfig(setup(files)), message);
});

void test('config: bench key: suites, k and maxTokens come from the last of the user and local config, with their defaults; a project config may not set it', () => {
  const resolved = (user?: object, project?: object) => resolveConfig({ ...setup({ user, project }), repo: 'owner/repo' }).bench;
  assert.deepEqual(resolved(undefined, undefined), { suites: ['default'], k: 3, maxTokens: null, retainTrials: 100, regression: 20 });
  assert.deepEqual(resolved({ bench: { suites: ['web', 'api'], maxTokens: 5000000 } }), { suites: ['web', 'api'], k: 3, maxTokens: 5000000, retainTrials: 100, regression: 20 });
  assert.deepEqual(resolved({ bench: { suites: ['web'], k: 5 }, repos: { 'owner/repo': { bench: { k: 1 } } } }), { suites: ['web'], k: 1, maxTokens: null, retainTrials: 100, regression: 20 });
  for (const [files, message] of [
    [{ project: { bench: { k: 1 } } }, /cedarloom\.json: bench: set it in the user or local config/],
    [{ user: { bench: { k: 0 } } }, /bench\.k: must be a whole number from 1 to 99/],
    [{ user: { bench: { suites: [] } } }, /bench\.suites: must be a non-empty list of suite names/],
    [{ user: { bench: { suites: ['web', 'web'] } } }, /bench\.suites: must be a non-empty list of suite names, each once/],
    [{ user: { bench: { suites: ['../web'] } } }, /bench\.suites: must be a non-empty list of suite names/],
    [{ user: { bench: { maxTokens: 0 } } }, /bench\.maxTokens: must be a whole number of tokens above 0/],
    [{ user: { bench: { budget: 1 } } }, /bench\.budget: unknown key/],
  ] as [Files, RegExp][]) assert.throws(() => resolveConfig(setup(files)), message);
});

void test('config: stacks, resumeOnReply and alerts.enabled are on by default and come from the nearest layer that sets them, which sources names; a project config may only turn them off', () => {
  const switches = [
    ['stacks', (on: boolean) => ({ stacks: on }), (r: Resolved) => r.stacks],
    ['resumeOnReply', (on: boolean) => ({ resumeOnReply: on }), (r: Resolved) => r.resumeOnReply],
    ['alerts.enabled', (on: boolean) => ({ alerts: { enabled: on } }), (r: Resolved) => r.alerts.enabled],
  ] as const;
  for (const [key, set, valueOf] of switches) {
    const at = (user?: object, project?: object) => {
      const result = resolveConfig({ ...setup({ user, project }), repo: 'owner/repo' });
      return [valueOf(result), result.sources[key]];
    };
    const owner = (on: boolean) => ({ owners: { owner: set(on) } }), repo = (on: boolean) => ({ repos: { 'owner/repo': set(on) } });
    assert.deepEqual(at(), [true, 'default'], key);
    for (const on of [true, false]) {
      assert.deepEqual(at({ ...set(!on), ...owner(on) }), [on, 'owner'], key);
      assert.deepEqual(at({ ...set(!on), ...repo(on) }), [on, 'local'], key);
      assert.deepEqual(at({ ...owner(!on), ...repo(on) }), [on, 'local'], key);
    }
    for (const user of [set(true), owner(true), repo(true)]) assert.deepEqual(at(user, set(false)), [false, 'project'], key);
    assert.throws(() => at(set(true), set(true)), new RegExp(`cedarloom\\.json: ${key.replace('.', '\\.')}: a project config may only switch it off; switch it on in the user or local config`));
  }
  for (const [files, message] of [
    [{ user: { alerts: false } }, /alerts: must be an object/],
    [{ user: { alerts: { enabled: 'no' } } }, /alerts\.enabled: must be true or false/],
  ] as [Files, RegExp][]) assert.throws(() => resolveConfig({ ...setup(files), repo: 'owner/repo' }), message);
});

void test('config: kaizen.auto is off by default, takes a weekly token limit and its rules, and only the user config sets it', () => {
  const resolved = (user?: object) => resolveConfig({ ...setup({ user }), repo: 'owner/repo' }).kaizen.auto;
  assert.equal(resolved(undefined), null);
  assert.deepEqual(resolved({ kaizen: { auto: { tokensPerWeek: 500000 } } }), { tokensPerWeek: 500000, actions: ['score', 'causes'], repos: null, hours: null });
  assert.deepEqual(resolved({ kaizen: { auto: { tokensPerWeek: 1, actions: ['causes'], repos: ['owner/repo'], hours: '22:00-06:00' } } }), { tokensPerWeek: 1, actions: ['causes'], repos: ['owner/repo'], hours: '22:00-06:00' });
  for (const [files, message] of [
    [{ user: { kaizen: { auto: {} } } }, /kaizen\.auto\.tokensPerWeek: must be a whole number of tokens above 0/],
    [{ user: { kaizen: { auto: { tokensPerWeek: 0 } } } }, /kaizen\.auto\.tokensPerWeek: must be a whole number of tokens above 0/],
    [{ user: { kaizen: { auto: { tokensPerWeek: 1, actions: ['file'] } } } }, /kaizen\.auto\.actions: must be a non-empty list of score and causes, each once/],
    [{ user: { kaizen: { auto: { tokensPerWeek: 1, hours: '08:00-08:00' } } } }, /kaizen\.auto\.hours: must be a window of time as HH:MM-HH:MM, its start and end different/],
    [{ user: { repos: { 'owner/repo': { kaizen: { auto: { tokensPerWeek: 1 } } } } } }, /kaizen/],
    [{ project: { kaizen: { auto: { tokensPerWeek: 1 } } } }, /kaizen: user config only/],
    [{ user: { scoring: { auto: true } } }, /scoring\.auto: unknown key/],
  ] as [Files, RegExp][]) assert.throws(() => resolveConfig({ ...setup(files), repo: 'owner/repo' }), message);
});

void test('config: a trigger entry with no trigger or flow that names no shipped trigger is refused with the shipped names', () => {
  const refused = (name: string) => { try { resolveConfig({ ...setup({ user: { flow: { triggers: { [name]: { enabled: false } } } } }), repo: 'owner/repo' }); } catch (e) { return refusal(e); } throw new Error(`${name} was not refused`); };
  assert.match(refused('nightly').message, /flow\.triggers\.nightly\.trigger: required for a new trigger; no shipped trigger is named nightly \(implement, refine, shape, red-main, alerts, pull-requests, maintain, backlog, maintain-merges, backlog-merges, triage, triage-opened, analyze\)/);
  assert.equal(resolveConfig({ ...setup({ user: { flow: { triggers: { implement: { enabled: false } } } } }), repo: 'owner/repo' }).flow.triggers['implement']?.enabled, false);
});

void test('config: default triggers: implement, refine, shape, red-main, alerts and pull-requests come from the default layer, shape and alerts off and the others on until the user, owner or local config switches one, the more specific of them winning and a project off winning', () => {
  const resolved = (user?: object, project?: object) => resolveConfig({ ...setup({ user, project }), repo: 'owner/repo' });
  const local = (settings: object) => ({ repos: { 'owner/repo': settings } });
  const build = (enabled: boolean) => ({ flow: { triggers: { implement: { enabled } } } });
  const none = resolved(undefined, undefined);
  assert.deepEqual(none.flow.triggers, {
    implement: { enabled: true, trigger: 'issue.labeled', filter: { labels: ['cl:ready-for-agent'] }, flow: 'builtin/implement' },
    refine: { enabled: true, trigger: 'issue.labeled', filter: { labels: ['cl:refine'] }, flow: 'builtin/refine' },
    shape: { enabled: false, trigger: 'issue.labeled', filter: { labels: ['cl:shape'] }, flow: 'builtin/shape' },
    'red-main': { enabled: true, trigger: 'branch.red', flow: 'builtin/implement' },
    alerts: { enabled: false, trigger: 'alert.opened', flow: 'builtin/implement', waitHours: 2 },
    'pull-requests': { enabled: true, trigger: 'pr.needs-care', flow: 'builtin/fix-pull-request' },
    maintain: { enabled: false, trigger: 'schedule', at: 'Mon 04:00', flow: 'builtin/maintain' },
    'maintain-merges': { enabled: false, trigger: 'merges', count: 25, flow: 'builtin/maintain' },
    backlog: { enabled: false, trigger: 'schedule', at: 'Thu 04:00', flow: 'builtin/backlog' },
    'backlog-merges': { enabled: false, trigger: 'merges', count: 25, flow: 'builtin/backlog' },
    triage: { enabled: false, trigger: 'schedule', at: 'daily 05:00', flow: 'builtin/triage' },
    'triage-opened': { enabled: false, trigger: 'issue.opened', flow: 'builtin/triage' },
    analyze: { enabled: false, trigger: 'schedule', at: 'Sat 04:00', flow: 'builtin/analyze' },
  });
  assert.equal(none.sources['flow.triggers.implement'], 'default');
  const at = setup({});
  const shown = spawnSync(process.execPath, [script, at.project], { encoding: 'utf8', env: { ...process.env, ...at.env } }).stdout;
  assert.match(shown, /^flow\.triggers\.implement \(default\): on, issue\.labeled cl:ready-for-agent -> builtin\/implement$/m);
  assert.match(shown, /^flow\.triggers\.shape \(default\): off, issue\.labeled cl:shape -> builtin\/shape$/m);
  for (const [user, project, enabled] of [
    [undefined, undefined, true],
    [build(false), undefined, false],
    [build(true), undefined, true],
    [local(build(true)), undefined, true],
    [{ ...build(true), ...local(build(false)) }, undefined, false],
    [{ ...build(false), ...local(build(true)) }, undefined, true],
    [build(true), build(false), false],
  ] as [object | undefined, object | undefined, boolean][]) assert.equal(resolved(user, project).flow.triggers['implement']?.enabled, enabled, JSON.stringify({ user, project }));
  const on = resolved(build(true));
  assert.deepEqual([on.sources['flow.triggers.implement'], on.flow.triggers['shape']?.enabled], ['user', false]);
  assert.equal(resolved(undefined, build(false)).flow.triggers['implement']?.enabled, false);
  // Comment keys (//) are no trigger and no field, at any depth.
  const commented = resolved({ flow: { triggers: { '// why': 'labels start work', implement: { '// note': 'on here', enabled: true } } } }).flow.triggers;
  assert.deepEqual(Object.keys(commented), ['implement', 'refine', 'shape', 'red-main', 'alerts', 'pull-requests', 'maintain', 'maintain-merges', 'backlog', 'backlog-merges', 'triage', 'triage-opened', 'analyze']);
  assert.deepEqual(commented['implement'], { enabled: true, trigger: 'issue.labeled', filter: { labels: ['cl:ready-for-agent'] }, flow: 'builtin/implement' });
  assert.throws(() => resolved(undefined, build(true)), /cedarloom\.json: flow\.triggers\.implement\.enabled: a project config may only switch a trigger off/);
  assert.equal(resolved(local(build(true)), build(false)).flow.triggers['implement']?.enabled, false);
  // Their label follows labels, and the flow of implement flow.default; a layer sets only their switch, flow and activeHours.
  const renamed = resolved({ labels: { ready: 'go', shape: 'plan it' }, flow: { default: 'builtin/implement-review', triggers: { implement: { activeHours: '22:00-06:00' } } } }).flow.triggers;
  assert.deepEqual([renamed['implement']?.filter, renamed['implement']?.flow, renamed['implement']?.activeHours, renamed['implement']?.enabled, renamed['shape']?.filter], [{ labels: ['go'] }, 'builtin/implement-review', '22:00-06:00', true, { labels: ['plan it'] }]);
  assert.throws(() => resolved({ flow: { triggers: { implement: { filter: { labels: ['go'] } } } } }), /flow\.triggers\.implement\.filter: the default trigger implement takes only enabled, flow, activeHours; its filter comes from labels\.ready/);
  assert.throws(() => resolved({ flow: { triggers: { 'red-main': { maxRunsPerWindow: { runs: 1, minutes: 60 } } } } }), /flow\.triggers\.red-main\.maxRunsPerWindow: the default trigger red-main takes only enabled, flow, activeHours;/);
  // No default trigger is named ready: a layer that switches one is a trigger without its event and flow.
  assert.throws(() => resolved({ flow: { triggers: { ready: { enabled: true } } } }), /flow\.triggers\.ready/);
});

void test('config: trigger flow: each default trigger takes flow from the user, owner and local config, the most specific winning, sources name the layer, and a project config that sets it is refused', () => {
  const resolved = (user?: object, project?: object) => resolveConfig({ ...setup({ user, project }), repo: 'owner/repo' });
  for (const name of ['implement', 'refine', 'shape', 'red-main', 'alerts', 'pull-requests', 'maintain', 'maintain-merges', 'backlog', 'backlog-merges', 'triage', 'triage-opened', 'analyze']) {
    const flow = (id: string) => ({ flow: { triggers: { [name]: { flow: id } } } });
    const of = (user: object) => { const r = resolved(user); return [r.flow.triggers[name]?.flow, r.sources[`flow.triggers.${name}.flow`]]; };
    assert.equal(resolved().sources[`flow.triggers.${name}.flow`], 'default', name);
    assert.deepEqual(of(flow('one')), ['one', 'user'], name);
    assert.deepEqual(of({ ...flow('one'), owners: { owner: flow('two') } }), ['two', 'owner'], name);
    assert.deepEqual(of({ ...flow('one'), owners: { owner: flow('two') }, repos: { 'owner/repo': flow('three') } }), ['three', 'local'], name);
    // Also at the value the layers before it give, as a set flow comes before flow.select.
    for (const id of ['two', 'one']) assert.throws(() => resolved(flow('one'), flow(id)), new RegExp(`flow\\.triggers\\.${name}\\.flow: a project config may not change it`), `${name} ${id}`);
  }
  // A layer that sets only the switch sets no flow; a batch follows implement's flow where flow.batch.flow names none.
  const both = resolved({ flow: { triggers: { implement: { flow: 'one' } } }, repos: { 'owner/repo': { flow: { triggers: { implement: { enabled: false } } } } } });
  assert.deepEqual(['flow', 'enabled'].map((key) => both.sources[`flow.triggers.implement.${key}`]), ['user', 'local']);
  assert.deepEqual(both.flow.batch.flow, { low: 'one', medium: 'one', high: 'one' });
});

void test('config: the events branch.red, alert.opened and pr.needs-care are refused on a trigger of your own in every layer, with the reason', () => {
  const own = (trigger: string) => ({ flow: { triggers: { mine: { enabled: true, trigger, flow: 'audit' } } } });
  for (const [trigger, shipped] of [['branch.red', 'red-main'], ['alert.opened', 'alerts'], ['pr.needs-care', 'pull-requests']] as const) {
    const why = new RegExp(`flow\\.triggers\\.mine\\.trigger: ${trigger} is for the shipped trigger ${shipped} alone`);
    for (const user of [own(trigger), { owners: { owner: own(trigger) } }, { repos: { 'owner/repo': own(trigger) } }]) assert.throws(() => resolveConfig({ ...setup({ user }), repo: 'owner/repo' }), why);
  }
  // Nor may a later layer move a trigger onto one.
  assert.throws(() => resolveConfig({ ...setup({ user: { ...own('pr.merged'), repos: { 'owner/repo': { flow: { triggers: { mine: { trigger: 'branch.red' } } } } } } }), repo: 'owner/repo' }), /branch\.red is for the shipped trigger red-main alone/);
});

void test('config: alerts.waitHours: 2 by default, whole hours from 0 to 168 in the user, owner and local configs, for the trigger alerts alone', () => {
  const resolved = (user?: object, project?: object) => resolveConfig({ ...setup({ user, project }), repo: 'owner/repo' }).flow.triggers['alerts']?.waitHours;
  const alerts = (waitHours: unknown) => ({ flow: { triggers: { alerts: { waitHours } } } });
  assert.deepEqual([resolved(), resolved(alerts(5)), resolved({ ...alerts(5), repos: { 'owner/repo': alerts(0) } })], [2, 5, 0]);
  for (const bad of [-1, 1.5, 169, '2']) assert.throws(() => resolved(alerts(bad)), /flow\.triggers\.alerts\.waitHours: must be a whole number from 0 to 168/, String(bad));
  assert.throws(() => resolved({ flow: { triggers: { 'red-main': { waitHours: 1 } } } }), /red-main takes only enabled, flow, activeHours; its waitHours does not apply to it/);
  assert.throws(() => resolved({ flow: { triggers: { mine: { enabled: true, trigger: 'pr.merged', flow: 'audit', waitHours: 1 } } } }), /flow\.triggers\.mine\.waitHours: only for the trigger alerts/);
  assert.throws(() => resolved({}, alerts(9)), /flow\.triggers\.alerts\.waitHours: a project config may not change it/);
});

void test('config: mergeHours is false by default and takes false or a window', () => {
  const hours = (mergeHours?: unknown) => resolveConfig(setup({ user: mergeHours === undefined ? {} : { mergeHours } })).mergeHours;
  assert.deepEqual([hours(), hours(false), hours('22:00-06:00')], [false, false, '22:00-06:00']);
  for (const bad of [true, '9-18', '09:00-09:00', null]) assert.throws(() => hours(bad), /mergeHours: must be false or a window of local time/, String(bad));
});

void test('config: reviewBots.logins is coderabbitai[bot] while no layer sets it; the lists set replace it and add up, and an empty one names no bot', () => {
  const bots = (user?: object, project?: object) => { const r = resolveConfig({ ...setup({ user, project }), repo: 'owner/repo' }); return [r.reviewBots.logins, r.sources['reviewBots.logins']]; };
  const set = (...logins: string[]) => ({ reviewBots: { logins } });
  assert.deepEqual(bots(), [['coderabbitai[bot]'], 'default']);
  assert.deepEqual(bots(set('a[bot]')), [['a[bot]'], 'user']);
  assert.deepEqual(bots(set('a[bot]'), set('b[bot]')), [['a[bot]', 'b[bot]'], 'project']);
  assert.deepEqual(bots(set()), [[], 'user']);
  assert.deepEqual(bots(set('a[bot]'), set()), [['a[bot]'], 'user']);
  assert.throws(() => bots({ reviewBots: { fix: { medium: false } } }), /reviewBots\.fix/);
});

void test('config: owner layer: an owners section reaches each repository of its owner, ignoring case, between the user and the local config', () => {
  const build = (enabled: boolean) => ({ flow: { triggers: { implement: { enabled } } } });
  const user = { ...build(false), features: { judge: false }, owners: { Owner: { ...build(true), features: { judge: true }, models: { light: pair('opus', 'high') } } }, repos: { 'owner/off': build(false) } };
  const at = setup({ user });
  const of = (repo: string) => resolveConfig({ ...at, repo });
  const repo = of('owner/repo');
  assert.deepEqual([repo.flow.triggers['implement']?.enabled, repo.features.judge, repo.models.light.layer], [true, true, 'owner']);
  assert.deepEqual([repo.sources['flow.triggers.implement'], repo.sources['features.judge']], ['owner', 'owner']);
  assert.match(repo.files.owner ?? '', /cedarloom\.json owners\["Owner"\]$/);
  assert.equal(of('owner/off').flow.triggers['implement']?.enabled, false);
  const other = of('other/repo');
  assert.deepEqual([other.flow.triggers['implement']?.enabled, other.features.judge, other.files.owner], [false, false, undefined]);
  // The owner layer may not lower a role below the user config's, as a local section may not.
  const lowered = setup({ user: { models: { light: pair('opus', 'high') }, owners: { owner: { models: { light: pair('haiku', 'medium') } } } } });
  assert.throws(() => resolveConfig({ ...lowered, repo: 'owner/repo' }), /owners\["owner"\]\.models\.light.*cannot lower a role/s);
});

void test('config: owner section refused: a key no repos section takes, a key that is no login, and one owner twice', () => {
  for (const [owners, rule] of [
    [{ owner: { maxNeedsOwner: 2 } }, /owners\["owner"\]\.maxNeedsOwner: unknown key/],
    [{ owner: { path: '/srv/repo' } }, /owners\["owner"\]\.path: unknown key/],
    [{ owner: { rules: { extra: '/r.md' } } }, /owners\["owner"\]\.rules: unknown key/],
    [{ 'owner/repo': {} }, /owners\["owner\/repo"\]: must name a GitHub user or organization login/],
    [{ Owner: {}, owner: {} }, /owners\["owner"\]: names the same owner as owners\["Owner"\]/],
    [{ owner: { features: { kaizen: true } } }, /owners\["owner"\]\.features\.kaizen: only the user config may set it/],
    [[], /owners: must be an object/],
  ] as [object, RegExp][]) assert.throws(() => resolveConfig({ ...setup({ user: { owners } }), repo: 'owner/repo' }), rule, JSON.stringify(owners));
});

void test('config: schedule triggers default: the four default run triggers start off, a layer switches one on and sets its time, count and models', () => {
  const resolved = (user?: object, project?: object) => resolveConfig({ ...setup({ user, project }), repo: 'owner/repo' });
  const t = resolved(undefined, undefined).flow.triggers;
  assert.deepEqual(['maintain', 'backlog', 'maintain-merges', 'backlog-merges'].map((n) => [n, t[n]?.enabled, t[n]?.trigger, t[n]?.at ?? t[n]?.count, t[n]?.flow]), [
    ['maintain', false, 'schedule', 'Mon 04:00', 'builtin/maintain'],
    ['backlog', false, 'schedule', 'Thu 04:00', 'builtin/backlog'],
    ['maintain-merges', false, 'merges', 25, 'builtin/maintain'],
    ['backlog-merges', false, 'merges', 25, 'builtin/backlog'],
  ]);
  assert.equal('schedules' in resolved(undefined, undefined), false);
  const on = resolved({ flow: { triggers: { maintain: { enabled: true, at: 'Tue 05:00', models: pair('opus', 'high') }, 'backlog-merges': { enabled: true, count: 10 } } } }).flow.triggers;
  assert.deepEqual([on['maintain']?.enabled, on['maintain']?.at, on['maintain']?.models, on['backlog-merges']?.enabled, on['backlog-merges']?.count], [true, 'Tue 05:00', pair('opus', 'high'), true, 10]);
  assert.throws(() => resolved({ flow: { triggers: { maintain: { trigger: 'merges' } } } }), /flow\.triggers\.maintain\.trigger: the default trigger maintain takes only enabled, flow, activeHours, timezone, maxRunsPerWindow, models, precheck, at/);
  assert.throws(() => resolved({ flow: { triggers: { triage: { models: pair('opus', 'high') } } } }), /flow\.triggers\.triage\.models: the default trigger triage takes only enabled, flow, activeHours, timezone, maxRunsPerWindow, precheck, at/);
  assert.throws(() => resolved({ flow: { triggers: { maintain: { models: pair('opus', 'huge') } } } }), /flow\.triggers\.maintain\.models\[0\]\.effort: must be one of/);
  assert.throws(() => resolved(undefined, { flow: { triggers: { maintain: { models: pair('opus', 'high') } } } }), /flow\.triggers\.maintain\.models: a project config may not set it/);
});

void test('config: labels by role: the user config renames a role, a repository section renames it there, the others keep their defaults', () => {
  const resolved = (user: object) => resolveConfig({ ...setup({ user }), repo: 'owner/repo' }).labels;
  const renamed = resolved({ labels: { needsHuman: 'needs-owner', ready: 'go' }, repos: { 'owner/repo': { labels: { ready: 'agent: go' } } } });
  assert.deepEqual([renamed.needsHuman, renamed.ready, renamed.session], ['needs-owner', 'agent: go', 'cl:session']);
  // Two roles may not share a name, ignoring case: in one layer, or once the layers are merged.
  assert.throws(() => resolved({ labels: { ready: 'Go', deferred: 'go' } }), /labels: ready and deferred share a name/);
  assert.throws(() => resolved({ labels: { ready: 'CL:Session' } }), /labels: ready and session share a name over the layers/);
  assert.throws(() => resolved({ labels: { ready: 'go' }, repos: { 'owner/repo': { labels: { session: 'go' } } } }), /labels: ready and session share a name over the layers/);
  // An explicit name wins over a default: model set to the vendor default is kept, and the unset vendor role moves to cl:vendor-pick; an explicit vendor of the same name is still refused.
  const taken = resolved({ labels: { model: 'cl:vendor' } });
  assert.deepEqual([taken.model, taken.vendor], ['cl:vendor', 'cl:vendor-pick']);
  assert.equal(resolved({ labels: { model: 'cl' } }).vendor, 'cl:vendor-pick');
  assert.throws(() => resolved({ labels: { model: 'cl:vendor', vendor: 'cl:vendor' } }), /labels: model and vendor share a name/);
  assert.throws(() => resolved({ labels: { model: 'cl:vendor' }, repos: { 'owner/repo': { labels: { vendor: 'cl:vendor' } } } }), /labels: model and vendor share a name over the layers/);
});

void test('config: project labels refused: a cedarloom.json that sets labels is refused', () => {
  assert.throws(() => resolveConfig({ ...setup({ project: { labels: { needsHuman: 'ok-to-merge' } } }), repo: 'owner/repo' }), /cedarloom\.json: labels: set it in the user or local config/);
});

void test('config: a malformed limit or label is refused', () => {
  for (const [files, message] of [
    ...[0, 1001, 2.5, '3'].flatMap((n) => [
      [{ user: { maxOpenPullRequests: n } }, /^.*: maxOpenPullRequests: must be a whole number from 1 to 1000/],
      [{ user: { owners: { acme: { workMode: 'maintain', maxOpenPullRequests: n } } } }, /owners\["acme"\]\.maxOpenPullRequests: must be a whole number from 1 to 1000/],
      [{ project: { limits: { maxOpenPullRequests: n } } }, /cedarloom\.json: limits\.maxOpenPullRequests: must be a whole number from 1 to 1000/],
    ]),
    ...[0, 129, 2.5, '3'].map((n) => [{ user: { repos: { 'owner/repo': { workMode: 'maintain', maxWorkers: n } } } }, /repos\["owner\/repo"\]\.maxWorkers: must be "auto" or a whole number from 1 to 128/]),
    [{ project: { limits: { maxWorkers: 'auto' } } }, /cedarloom\.json: limits\.maxWorkers: must be a whole number from 1 to 128/],
    [{ user: { limits: { maxWorkers: 1 } } }, /limits: unknown key/],
    ...['', 'a,b', ' ready', 'ready ', '-ready', 'x'.repeat(51), 'a\u0007b', 7].map((label) => [{ user: { labels: { ready: label } } }, /labels\.ready: must be a label name of 1 to 50 characters/]),
  ] as [Files, RegExp][]) assert.throws(() => resolveConfig({ ...setup(files), repo: 'owner/repo' }), message);
});

void test('config: a repository\'s limits come from its entry, else the host\'s, never its priority, and a project value counts only below them', () => {
  const limits = (user?: object, project?: object) => resolveConfig({ ...setup({ user, project }), repo: 'owner/repo' }).limits;
  const entry = (e: object) => ({ repos: { 'owner/repo': e } });
  assert.deepEqual(limits(undefined, undefined), { maxWorkers: 'auto', maxOpenPullRequests: 20 });
  assert.deepEqual(limits(entry({ priority: 'high' }), { limits: { maxWorkers: 3 } }), { maxWorkers: 3, maxOpenPullRequests: 20 });
  assert.deepEqual(limits(entry({ maxWorkers: 6, maxOpenPullRequests: 3 }), { limits: { maxWorkers: 6 } }), { maxWorkers: 6, maxOpenPullRequests: 3 });
  assert.deepEqual(limits({ maxOpenPullRequests: 5, ...entry({ priority: 'low', maxWorkers: 'auto' }) }, { limits: { maxOpenPullRequests: 6 } }), { maxWorkers: 'auto', maxOpenPullRequests: 5 });
  assert.equal(resolveConfig(setup({ project: { limits: { maxWorkers: 1 } } })).limits, null);
});

void test('config: try names commands in a repository\'s entry of the user config alone; a project config, another section or a form that is no list of commands is refused', () => {
  const run = [['pnpm', 'dev', '--port', '{port}']];
  assert.doesNotThrow(() => resolveConfig(setup({ user: { repos: { 'o/r': { try: run } } } })));
  for (const [files, message] of [
    [{ project: { try: run } }, /cedarloom\.json: try: only the repository's entry in repos of the user config may set it/],
    [{ user: { try: run } }, /try: unknown key/],
    [{ user: { owners: { o: { try: run } } } }, /owners\["o"\]\.try: unknown key/],
    [{ user: { repos: { 'o/r': { try: ['pnpm dev'] } } } }, /repos\["o\/r"\]\.try: must be a list of 1 or more commands/],
    [{ user: { repos: { 'o/r': { try: [[]] } } } }, /repos\["o\/r"\]\.try: must be a list of 1 or more commands/],
  ] as [Files, RegExp][]) assert.throws(() => resolveConfig(setup(files)), message);
  assert.ok(ownerSetting(['repos', 'o/r', 'try']));
});

void test('config: a project config may set priority to high, normal or low, and nothing else', () => {
  const priority = (project: object) => resolveConfig({ ...setup({ project }), repo: 'owner/repo' });
  assert.deepEqual([priority({ priority: 'low' }).priority, priority({ priority: 'low' }).ignored, priority({}).priority], ['low', [], null]);
  assert.throws(() => priority({ priority: 'urgent' }), /cedarloom\.json: priority: must be one of high, normal, low/);
});

void test('config: autonomy.level is the user config\'s, an entry\'s goes over it, and a project config only makes it stricter', () => {
  const resolved = (user?: object, project?: object, repo: string | null = 'owner/repo') => resolveConfig({ ...setup({ user, project }), ...(repo ? { repo } : {}) });
  const level = (user?: object, project?: object, repo?: string | null) => { const { autonomy, sources } = resolved(user, project, repo); return [autonomy.level, sources['autonomy.level']]; };
  const at = (name: string) => ({ autonomy: { level: name } });
  const owner = (o: object, r: object, top: object = {}) => ({ ...top, owners: { owner: { ...o } }, repos: { 'owner/repo': r } });
  assert.deepEqual(level(), ['none', 'default']);
  assert.deepEqual(level(at('high')), ['high', 'user']);
  assert.deepEqual(level(owner(at('medium'), {}, at('full'))), ['medium', 'owner']);
  assert.deepEqual(level(owner(at('none'), at('high'), at('low'))), ['high', 'local']);
  assert.deepEqual(level(owner({}, at('medium')), at('high')), ['medium', 'local']);
  assert.deepEqual(level(owner({}, at('medium')), at('none')), ['none', 'project']);
  // The user config's own level holds only until the project config asks more, and without a repository no entry counts.
  assert.deepEqual(level(at('full'), at('low')), ['low', 'project']);
  assert.equal(resolved(at('full'), at('low')).answers.merge.medium, 'ask');
  assert.deepEqual(level(owner({}, at('full'), at('low')), undefined, null), ['low', 'user']);
  // A worker's brief names the resolved level.
  const facts = (config: Resolved) => configFacts(config, 'claude', { state: 'off', why: 'not read in this test' }, 'medium');
  assert.match(facts(resolved(at('full'))), /^- autonomy: full: ask nothing/m);
  assert.match(facts(resolved()), /^- autonomy: none: a question goes in/m);
  assert.throws(() => resolved(undefined, at('full')), /cedarloom\.json: autonomy\.level: "full" is set only in the user config/);
  for (const [user, project, error] of [[at('loose'), undefined, /autonomy\.level: must be one of none, low, medium, high, full/], [owner({}, at('loose')), undefined, /repos\["owner\/repo"\]\.autonomy\.level: must be one of/], [undefined, at('strict'), /cedarloom\.json: autonomy\.level: must be one of none, low, medium, high(?!,)/]] as const) assert.throws(() => resolved(user, project), error);
});

void test('config: the command prints each role with its layer, and exits 1 on a refused file', () => {
  // The project is no git repository: the repos section applies to none, and the lookup goes on.
  const at = setup({ user: { models: { light: pair('haiku', 'medium') }, repos: { 'owner/repo': { models: { light: pair('fable', 'max') } } } } });
  const run = (project: string, ...args: string[]) => spawnSync(process.execPath, [script, project, ...args], { encoding: 'utf8', env: { ...process.env, ...at.env } });
  const printed = run(at.project);
  assert.equal(printed.status, 0);
  assert.match(printed.stdout, /^light: claude haiku medium \(user\)$/m);
  assert.match(printed.stdout, /^build\.medium: standard medium to high: claude sonnet medium \(default\)$/m);
  assert.match(printed.stdout, /^build\.critical: frontier medium to high: claude opus medium \(default\)$/m);
  const refused = setup({ project: { models: { light: pair('sonnet', 'low') } } });
  const failed = run(refused.project);
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /models\.light\[0\]\.effort: must be one of/);
});

void test('config: --json names the files by the layer names default, user, local and project', () => {
  const at = setup({ user: { repos: { 'owner/repo': { stacks: true } } }, project: {} });
  const printed = spawnSync(process.execPath, [script, '--repository', join(at.project, 'cedarloom.json'), '--repo', 'owner/repo', '--json'], { encoding: 'utf8', env: { ...process.env, ...at.env } });
  assert.equal(printed.status, 0, printed.stderr);
  assert.deepEqual(Object.keys(JSON.parse(printed.stdout).files), ['default', 'user', 'local', 'project']);
});

void test('config: --json gives sources per key: the layer that decides each feature and setting, else default, and feature details: each feature with its value, default, layer and model use', () => {
  const at = setup({
    user: { mode: 'away', maxWorkers: 2, features: { rules: false, judge: true }, monitor: { mishaps: true }, alerts: { enabled: false }, repos: { 'owner/repo': { features: { scores: false, bench: true }, trustedAuthors: ['app[bot]'], labels: { ready: 'go' }, workMode: 'maintain', maxOpenPullRequests: 3, autonomy: { actions: { merge: { upTo: 'critical' } } } } } },
    project: { features: { rules: true }, trustedAuthors: [], flow: { triggers: { alerts: { enabled: false } } }, limits: { maxWorkers: 1 } },
  });
  const printed = spawnSync(process.execPath, [script, '--repository', join(at.project, 'cedarloom.json'), '--repo', 'owner/repo', '--json'], { encoding: 'utf8', env: { ...process.env, ...at.env } });
  assert.equal(printed.status, 0, printed.stderr);
  const { sources, featureDetails } = JSON.parse(printed.stdout);
  assert.deepEqual(featureDetails, {
    rules: { key: 'features.rules', value: true, default: true, layer: 'project', model: false, scopes: ['user', 'owner', 'local', 'project'], project: 'on-only', parts: [] },
    guard: { key: 'features.guard', value: true, default: true, layer: 'default', model: false, scopes: ['user', 'owner', 'local', 'project'], project: 'on-only', parts: [] },
    away: { key: 'features.away', value: true, default: true, layer: 'default', model: false, scopes: ['user', 'owner', 'local', 'project'], project: 'on-only', parts: [] },
    scores: { key: 'features.scores', value: false, default: true, layer: 'local', model: false, scopes: ['user', 'owner', 'local', 'project'], project: 'on-only', parts: [] },
    judge: { key: 'features.judge', value: true, default: false, layer: 'user', model: true, scopes: ['user', 'owner', 'local'], project: null, parts: [] },
    bench: { key: 'features.bench', value: true, default: false, layer: 'local', model: true, scopes: ['user', 'owner', 'local'], project: null, parts: [] },
    kaizen: { key: 'features.kaizen', value: false, default: false, layer: 'default', model: true, scopes: ['user'], project: null, parts: [] },
    cswap: { key: 'features.cswap', value: false, default: false, layer: 'default', model: false, scopes: ['user'], project: null, parts: [] },
    ponytail: { key: 'features.ponytail', value: false, default: false, layer: 'default', model: false, scopes: ['user'], project: null, parts: [] },
    alerts: { key: 'alerts.enabled', value: false, default: true, layer: 'user', model: false, scopes: ['user', 'owner', 'local', 'project'], project: 'off-only', parts: [{ key: 'flow.triggers.alerts.enabled', value: false, default: false, layer: 'project', model: true, scopes: ['user', 'owner', 'local', 'project'], project: 'off-only' }] },
    monitor: { key: 'monitor.scripts', value: true, default: true, layer: 'default', model: false, scopes: ['user'], project: null, parts: [] },
    schedules: {
      key: null,
      value: false,
      default: false,
      layer: 'default',
      model: false,
      scopes: [],
      project: null,
      parts: [
        { key: 'flow.triggers.maintain.enabled', value: false, default: false, layer: 'default', model: true, scopes: ['user', 'owner', 'local', 'project'], project: 'off-only' },
        { key: 'flow.triggers.backlog.enabled', value: false, default: false, layer: 'default', model: true, scopes: ['user', 'owner', 'local', 'project'], project: 'off-only' },
        { key: 'flow.triggers.maintain-merges.enabled', value: false, default: false, layer: 'default', model: true, scopes: ['user', 'owner', 'local', 'project'], project: 'off-only' },
        { key: 'flow.triggers.backlog-merges.enabled', value: false, default: false, layer: 'default', model: true, scopes: ['user', 'owner', 'local', 'project'], project: 'off-only' },
        { key: 'flow.triggers.triage.enabled', value: false, default: false, layer: 'default', model: true, scopes: ['user', 'owner', 'local', 'project'], project: 'off-only' },
        { key: 'flow.triggers.triage-opened.enabled', value: false, default: false, layer: 'default', model: true, scopes: ['user', 'owner', 'local', 'project'], project: 'off-only' },
        { key: 'flow.triggers.analyze.enabled', value: false, default: false, layer: 'default', model: true, scopes: ['user', 'owner', 'local', 'project'], project: 'off-only' },
      ],
    },
  });
  // Narrowing a scheduled trigger's time in project config without setting enabled leaves its enabled part's layer on owner.
  const narrowed = setup({
    user: { owners: { owner: { flow: { triggers: { alerts: { enabled: true }, maintain: { enabled: true } } } } } },
    project: { flow: { triggers: { maintain: { at: 'Mon 05:00' } } } },
  });
  const narrowedOut = spawnSync(process.execPath, [script, '--repository', join(narrowed.project, 'cedarloom.json'), '--repo', 'owner/repo', '--json'], { encoding: 'utf8', env: { ...process.env, ...narrowed.env } });
  assert.equal(narrowedOut.status, 0, narrowedOut.stderr);
  const narrowedDetails = JSON.parse(narrowedOut.stdout).featureDetails;
  const maintainPart = narrowedDetails.schedules.parts[0];
  const alertsPart = narrowedDetails.alerts.parts[0];
  assert.deepEqual([maintainPart.key, maintainPart.value, maintainPart.layer], ['flow.triggers.maintain.enabled', true, 'owner']);
  assert.deepEqual([alertsPart.key, alertsPart.value, alertsPart.layer], ['flow.triggers.alerts.enabled', true, 'owner']);
  assert.deepEqual(
    Object.fromEntries(['features.rules', 'features.scores', 'features.guard', 'monitor.scripts', 'monitor.mishaps', 'mode', 'maxWorkers', 'trustedAuthors', 'alerts.enabled', 'flow.triggers.alerts.enabled', 'autonomy.actions.merge', 'flow.triggers.implement', 'labels.ready', 'daysKept', 'limits.maxWorkers', 'limits.maxOpenPullRequests'].map((key) => [key, sources[key]])),
    { 'features.rules': 'project', 'features.scores': 'local', 'features.guard': 'default', 'monitor.scripts': 'default', 'monitor.mishaps': 'user', mode: 'user', maxWorkers: 'user', trustedAuthors: 'local', 'alerts.enabled': 'user', 'flow.triggers.alerts.enabled': 'project', 'autonomy.actions.merge': 'local', 'flow.triggers.implement': 'default', 'labels.ready': 'local', daysKept: 'default', 'limits.maxWorkers': 'project', 'limits.maxOpenPullRequests': 'local' },
  );
});

void test('config: the hook leaves out a refused project cedarloom.json, naming it and its first refused key, and reads no FIFO or endless file', () => {
  // Linux only: /proc/self/pagemap reads as a regular file of size 0 that never ends.
  const plant: ((file: string) => boolean)[] = [
    (file) => (writeFileSync(file, JSON.stringify({ models: { review: [{ command: 'x', plantedFeature: true }], light: pair('opus', 'high') } })), true),
    (file) => spawnSync('mkfifo', [file]).status === 0,
    ...(process.platform === 'linux' ? [(file: string) => (symlinkSync('/proc/self/pagemap', file), true)] : []),
  ];
  for (const make of plant) {
    const at = setup({ user: { models: { light: pair('haiku', 'medium') } } });
    const file = join(at.project, 'cedarloom.json');
    assert.ok(make(file));
    const run = spawnSync(process.execPath, [script, at.project, '--hook'], { encoding: 'utf8', env: { ...process.env, ...at.env }, timeout: 10_000, killSignal: 'SIGKILL' });
    assert.equal(run.status, 0, run.stderr);
    const { systemMessage, hookSpecificOutput } = JSON.parse(run.stdout);
    assert.ok(systemMessage.includes(file), systemMessage);
    // The repository's own text reaches only the user, never the model's context.
    assert.ok(!hookSpecificOutput.additionalContext.includes('plantedFeature'), hookSpecificOutput.additionalContext);
  }
});

void test('config: --roles leaves out a project config that adds a codex reviewer and lists the reviewers of the other layers', () => {
  const at = setup({ user: { models: { review: [pair('opus', 'high'), { command: 'my-review' }] } }, project: { models: { review: [[candidate('codex', 'gpt-5-codex', 'medium')]] } } });
  const run = spawnSync(process.execPath, [script, at.project, '--roles'], { encoding: 'utf8', env: { ...process.env, ...at.env } });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stderr, /cedarloom\.json: models\.review\[0\]\[0\]\.agent: a project config names Claude candidates only/);
  assert.match(run.stdout, /reviewers claude opus high; command `my-review` \(/);
  assert.match(run.stdout, /verifier opus high/);
  assert.ok(!run.stdout.includes('codex'), run.stdout);
});

void test('config: --roles names each role\'s grade row or first candidate on its agent, else the agent default, and a reviewer\'s first candidate that runs there', () => {
  const at = setup({
    user: {
      models: {
        build: [candidate('claude', 'opus', 'high'), candidate('codex', 'gpt-x', 'high'), candidate('antigravity', 'gemini-x-high'), candidate('opencode', 'anthropic/claude-x', 'high')],
        light: 'standard',
        review: [[candidate('opencode', 'anthropic/claude-x', 'high'), candidate('codex', 'gpt-x', 'medium'), candidate('claude', 'opus', 'high')]],
      },
      // A grade's row on the session's agent, though the grades run on Claude alone here.
      grades: { codex: { standard: { model: 'gpt-y', effort: 'xhigh' } }, antigravity: { standard: [{ model: 'gemini-y-medium' }] } },
    },
  });
  // No agy or codex on the PATH: their lists cannot be read.
  const line = (agent: string) => {
    const run = spawnSync(process.execPath, [script, at.project, '--roles', '--agent', agent], { encoding: 'utf8', env: { ...process.env, ...at.env, PATH: '' } });
    assert.equal(run.status, 0, run.stderr);
    return run.stdout;
  };
  assert.match(line('codex'), /build gpt-x high .*reviewers codex gpt-x medium .*verifier the Codex default model .*light gpt-y xhigh/);
  assert.match(line('antigravity'), /build gemini-x-high .*reviewers codex gpt-x medium .*light gemini-y-medium/);
  assert.match(line('opencode'), /build anthropic\/claude-x high .*reviewers opencode anthropic\/claude-x high .*verifier the OpenCode default model .*light the OpenCode default model/);
  assert.match(line('claude'), /build opus high .*reviewers codex gpt-x medium .*verifier opus high .*light sonnet medium/);
});

void test('config: --notes prints the notes of the agent it names', () => {
  const notes = (...args: string[]) => spawnSync(process.execPath, [script, '--notes', ...args], { encoding: 'utf8' });
  assert.match(notes().stdout, /^# Agent notes: Claude Code\n/);
  assert.match(notes('--agent', 'copilot').stdout, /^# Agent notes: Copilot CLI\n/);
  assert.equal(notes('--roles').status, 1);
});

void test('config: the hook leaves out a user config with an unknown key and warns, and the command still exits 1 on it', () => {
  const at = setup({ user: { bogusKey: 1 }, project: { models: { light: pair('opus', 'high') } } });
  const run = (...args: string[]) => spawnSync(process.execPath, [script, at.project, ...args], { encoding: 'utf8', env: { ...process.env, ...at.env } });
  const hook = run('--hook');
  assert.equal(hook.status, 0, hook.stderr);
  const { systemMessage, hookSpecificOutput } = JSON.parse(hook.stdout);
  assert.match(systemMessage, /^CedarLoom config: left out .*cedarloom\.json: bogusKey: unknown key/);
  assert.equal(hookSpecificOutput.additionalContext, 'CedarLoom config: the user config was refused and left out.\nCedarLoom: active');
  assert.match(run('--roles').stdout, /light opus high/);
  assert.equal(run('--json').status, 1);
});

void test('config: the project config from stdin at a commit, so a working-tree edit does not change the lookup, with --repo naming the local section', () => {
  const at = setup({ user: { repos: { 'owner/repo': { models: { build: pair('opus', 'high') } } } }, project: { models: { light: pair('sonnet', 'high') } } });
  const git = (...args: string[]) => {
    const done = spawnSync('git', ['-C', at.project, '-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' });
    assert.equal(done.status, 0, done.stderr);
    return done.stdout;
  };
  git('init', '--quiet');
  git('add', 'cedarloom.json');
  git('commit', '--quiet', '-m', 'policy');
  const commit = git('rev-parse', 'HEAD').trim();
  writeFileSync(join(at.project, 'cedarloom.json'), JSON.stringify({ models: { light: pair('haiku', 'medium') } }));
  const input = git('show', `${commit}:cedarloom.json`);
  const looked = spawnSync(process.execPath, [script, '--repository', '-', '--repo', 'owner/repo', '--json'], { input, cwd: at.project, encoding: 'utf8', env: { ...process.env, ...at.env } });
  assert.equal(looked.status, 0, looked.stderr);
  const { models } = JSON.parse(looked.stdout);
  assert.deepEqual(models.light, role('sonnet', 'high', 'project'));
  assert.deepEqual(models.build, role('opus', 'high', 'local'));
});

void test('config: replay answers each recorded decision by the picked level, own levels and changed rows included, and counts one it cannot tell', () => {
  const line = (n: number, action: string, risk: string, answer: string, repo: string | null = 'o/a') => ({ n, repo, row: { action, risk, answer } });
  const lines = [
    line(1, 'merge', 'medium', 'notify'), line(2, 'merge', 'high', 'ask'), line(3, 'questions', 'critical', 'ask'), line(4, 'closes', 'critical', 'allow'),
    line(5, 'ciPaths', 'critical', 'ask'), line(6, 'dependencies', 'critical', 'ask'), line(7, 'ready', 'low', 'notify'),
    line(8, 'merge', 'high', 'ask', null), line(9, 'renamed', 'high', 'ask'), { n: 10, repo: 'o/a' },
  ];
  const levels = { careful: { merge: { upTo: 'medium', answer: 'allow' }, questions: { upTo: 'critical' } } };
  const user = { autonomy: { level: 'medium', levels, actions: { closes: 'allow', dependencies: { block: [{ package: 'evil' }] } } } };
  const as = (level: string, doc: object = user, at?: string) => {
    const { changed, same, notReplayable } = replay(lines, doc as Record<string, unknown>, level, at, () => null);
    return [changed.map((c) => [c.n, c.answer, c.would]), same, notReplayable];
  };
  assert.deepEqual(as('none'), [[[1, 'notify', 'ask'], [7, 'notify', 'ask']], 5, 3]);
  // The owner-only kinds ask at full too, and a list of dependencies could still ask there.
  assert.deepEqual(as('full'), [[[2, 'ask', 'notify'], [3, 'ask', 'notify']], 4, 4]);
  assert.deepEqual(as('careful'), [[[1, 'notify', 'allow'], [3, 'ask', 'notify'], [7, 'notify', 'ask']], 4, 3]);
  // A repository's own level stays where the top one is picked, and is the one replaced where the repository is named; the ready label asks where any context does.
  const own = { ...user, owners: { o: { workMode: 'maintain' } }, repos: { 'O/A': { autonomy: { level: 'medium' } } } };
  assert.deepEqual(as('full', own), [[], 7, 3]);
  assert.deepEqual(as('full', own, 'o/a'), [[[2, 'ask', 'notify'], [3, 'ask', 'notify']], 4, 4]);
});

void test('config: answers: levels name tables, actions override rows by layer, and a project config only tightens', () => {
  const answers = (user?: object, project?: object, repo = 'owner/repo') => resolveConfig({ ...setup({ user, project }), repo }).answers;
  const row = (medium: string, high: string, critical: string, low = medium) => ({ low, medium, high, critical });
  // A level of levels: its rows, the missing ones ask; an entry names it as well as the top level.
  const levels = { careful: { merge: { upTo: 'medium', answer: 'allow' }, removals: 'notify' } };
  const named = answers({ autonomy: { levels }, repos: { 'owner/repo': { workMode: 'maintain', autonomy: { level: 'careful' } } } });
  assert.deepEqual([named.merge, named.removals, named.closes], [row('allow', 'ask', 'ask'), row('notify', 'notify', 'notify'), row('ask', 'ask', 'ask')]);
  assert.equal(resolveConfig({ ...setup({ user: { autonomy: { level: 'careful', levels } } }), repo: 'owner/repo' }).autonomy.level, 'careful');
  // actions: the top level's, then the owner's entry's, then the repository's, each a row over the one before.
  const layered = answers({ autonomy: { level: 'full', actions: { merge: 'ask', closes: 'ask' } }, owners: { owner: { workMode: 'maintain', autonomy: { actions: { merge: { upTo: 'critical', answer: 'allow' } } } } }, repos: { 'owner/repo': { autonomy: { actions: { merge: { upTo: 'high', answer: 'allow' } } } } } });
  assert.deepEqual([layered.merge, layered.closes, layered.sensitivePaths], [row('allow', 'allow', 'ask'), row('ask', 'ask', 'ask'), row('notify', 'notify', 'notify')]);
  // The project config's level and actions only move a class toward ask, whichever layer sets the user config's.
  const tightened = answers({ repos: { 'owner/repo': { workMode: 'maintain', autonomy: { level: 'high', actions: { merge: { upTo: 'critical', answer: 'allow' } } } } } }, { autonomy: { level: 'medium', actions: { merge: { upTo: 'high' }, closes: 'allow' } } });
  assert.deepEqual([tightened.merge, tightened.closes], [row('notify', 'ask', 'ask'), row('notify', 'ask', 'ask')]);
  assert.deepEqual(answers({ autonomy: { level: 'full' } }, { autonomy: { level: 'none' } }).merge, row('ask', 'ask', 'ask'));
  // Each kind of the built-in owner-only list asks until actions sets its row; the project config only tightens it.
  assert.deepEqual(answers({ autonomy: { level: 'full', actions: { ciPaths: 'notify' } } }).ciPaths, row('notify', 'notify', 'notify'));
  assert.deepEqual(answers({ autonomy: { level: 'full', actions: { ciPaths: 'notify' } } }).hookPaths, row('ask', 'ask', 'ask'));
  assert.deepEqual(answers({ autonomy: { level: 'full', actions: { gatePaths: 'notify' } }, owners: { owner: { workMode: 'maintain', autonomy: { actions: { gatePaths: 'allow' } } } } }).gatePaths, row('allow', 'allow', 'allow'));
  assert.deepEqual(answers({ autonomy: { level: 'full', actions: { trustPaths: 'allow' } }, repos: { 'owner/repo': { workMode: 'maintain', autonomy: { actions: { trustPaths: 'ask' } } } } }).trustPaths, row('ask', 'ask', 'ask'));
  assert.deepEqual(answers({ autonomy: { level: 'full', actions: { providerPaths: 'allow' } } }, { autonomy: { actions: { providerPaths: 'notify' } } }).providerPaths, row('notify', 'notify', 'notify'));
  assert.deepEqual(answers({ autonomy: { level: 'full', actions: { supplyChainPaths: 'allow' } } }, { autonomy: { actions: { supplyChainPaths: 'ask' } } }).supplyChainPaths, row('ask', 'ask', 'ask'));
  // plans asks until actions sets its row; its block list names the kinds the owner keeps.
  assert.deepEqual(answers({ autonomy: { level: 'full', actions: { plans: 'notify' } } }).plans, row('notify', 'notify', 'notify'));
  assert.deepEqual(answers({ autonomy: { level: 'full', actions: { plans: { answer: 'allow', block: [{ kind: 'maintain' }] } } } }).plans, row('allow', 'allow', 'allow'));
  const kinds = resolveConfig({ ...setup({ user: { autonomy: { actions: { plans: { block: [{ kind: 'maintain' }] } } } }, project: { autonomy: { actions: { plans: { block: [{ kind: 'backlog' }] } } } } }), repo: 'owner/repo' }).scopes.plans;
  assert.deepEqual(['backlog', 'maintain', 'improve'].map((kind) => inScope(kinds, kind)), [false, false, true]);
  assert.throws(() => resolveConfig({ ...setup({ user: { autonomy: { actions: { plans: { block: [{ package: 'x' }] } } } } }), repo: 'owner/repo' }), /actions\.plans\.block: must be a list of objects \{ "kind": "<glob>" \}/);
  assert.throws(() => resolveConfig({ ...setup({ user: { autonomy: { actions: { plans: { block: [{ kind: 'Backlog' }] } } } } }), repo: 'owner/repo' }), /actions\.plans\.block: must be a list of objects.*each glob in lower case/);
  // The ownerPaths lists add up over the layers; a project config adds to block and may not set allow.
  const lists = (user?: object, project?: object) => resolveConfig({ ...setup({ user, project }), repo: 'owner/repo' }).ownerPaths.ciPaths;
  assert.deepEqual(lists({ ownerPaths: { ciPaths: { allow: ['.github/workflows/docs.yml'], block: ['deploy'] } }, repos: { 'owner/repo': { ownerPaths: { ciPaths: { block: ['ops'] } } } } }, { ownerPaths: { ciPaths: { block: ['infra', 'deploy'] } } }), { allow: ['.github/workflows/docs.yml'], block: ['deploy', 'ops', 'infra'] });
  assert.throws(() => lists({}, { ownerPaths: { ciPaths: { allow: ['.github/workflows/docs.yml'] } } }), /ownerPaths\.ciPaths\.allow: a project config may only add to the block list/);
  assert.throws(() => lists({ ownerPaths: { docs: { block: ['x'] } } }), /ownerPaths\.docs: unknown key/);
  assert.throws(() => lists({ ownerPaths: { ciPaths: { block: ['/etc'] } } }), /ownerPaths\.ciPaths\.block: must be a list of paths/);
  // actions lists: block lists add up over the layers, the nearest allow replaces; a project config adds block entries only.
  const scopes = (user?: object, project?: object) => resolveConfig({ ...setup({ user, project }), repo: 'owner/repo' }).scopes;
  const pkg = (...names: string[]) => names.map((name) => ({ package: name }));
  const deps = scopes({ autonomy: { actions: { dependencies: { allow: pkg('@types/*', 'left-pad'), block: pkg('evil-*') } } }, owners: { owner: { workMode: 'maintain', autonomy: { actions: { dependencies: { allow: pkg('lodash') } } } } }, repos: { 'owner/repo': { autonomy: { actions: { dependencies: { block: pkg('lodash-es') } } } } } }, { autonomy: { actions: { dependencies: { block: pkg('event-stream') } } } }).dependencies;
  assert.deepEqual(deps, { allow: [pkg('lodash')], block: pkg('evil-*', 'lodash-es', 'event-stream') });
  // A thing the allow list leaves out, or a block entry matches, is out of scope; block wins; an unnamed thing passes only without lists.
  assert.deepEqual(['lodash', 'left-pad', 'event-stream', undefined].map((n) => inScope(deps, n)), [true, false, false, false]);
  assert.equal(inScope({ allow: [pkg('a*')], block: pkg('ab') }, 'ab'), false);
  assert.equal(inScope({ allow: [], block: [] }, undefined), true);
  // The guard's actions take every context's lists, as it cannot tell the repository a call reaches.
  const runs = scopes({ autonomy: { actions: { dispatch: { allow: [{ workflow: 'docs*.yml' }] } } }, repos: { 'o/x': { workMode: 'maintain', autonomy: { actions: { dispatch: { allow: [{ workflow: '*.yml' }], block: [{ workflow: 'release.yml' }] } } } } } }).dispatch;
  assert.deepEqual(runs, { allow: [[{ workflow: 'docs*.yml' }], [{ workflow: 'docs*.yml' }], [{ workflow: '*.yml' }]], block: [{ workflow: 'release.yml' }] });
  // release: its entries name a tag, a glob matched in the tag's case, or a release pull request's provider, branch, label or title; a row without a class answer asks, as release is opt-in.
  const tags = scopes({ autonomy: { actions: { release: { allow: [{ tag: 'v*' }], block: [{ tag: 'v2.*' }] } } } }).release;
  assert.deepEqual(['v1.0.0', 'v2.0.0', 'V1.0.0', 'rc-1', undefined].map((n) => inScope(tags, n === undefined ? undefined : { tag: n })), [true, false, false, false, false]);
  const pulls = scopes({ autonomy: { actions: { release: { allow: [{ provider: 'changesets' }, { provider: 'release-please', label: 'release' }], block: [{ title: 'chore!: *' }] } } } }).release;
  const pull = (provider: string, label: string, title: string) => ({ provider, branch: 'b/x', label: [label], title });
  assert.deepEqual([pull('changesets', 'x', 'chore: v1'), pull('release-please', 'Release', 'chore: v1'), pull('release-please', 'x', 'chore: v1'), pull('changesets', 'x', 'chore!: v2'), { tag: 'v1.0.0' }].map((t) => inScope(pulls, t)), [true, true, false, false, false]);
  assert.throws(() => resolveConfig({ ...setup({ user: { autonomy: { actions: { release: { block: [{ tag: 'v*', provider: 'changesets' }] } } } } }), repo: 'owner/repo' }), /actions\.release\.block: must be a list of objects.*an entry of tag naming no other field/);
  assert.throws(() => resolveConfig({ ...setup({ user: { autonomy: { actions: { release: { block: [{ workflow: 'x' }] } } } } }), repo: 'owner/repo' }), /actions\.release\.block: must be a list of objects \{ "tag": "<glob>", "provider": "<glob>", "branch": "<glob>", "label": "<glob>", "title": "<glob>" \} of one or more of these fields/);
  // A config key is matched with the keys above it, and blocked where a block glob may match a key below it.
  const keys = { allow: [[{ key: 'models' }]], block: [{ key: 'models.build.*' }] };
  assert.deepEqual(['models.light', 'models', 'models.build', 'models.build.agent', 'notify'].map((k) => inScope(keys, k, true)), [true, false, false, false, false]);
  for (const [files, message] of [
    [{ project: { autonomy: { actions: { dependencies: { allow: pkg('x') } } } } }, /actions\.dependencies\.allow: a project config may only add to the block list/],
    [{ user: { autonomy: { actions: { merge: { allow: pkg('x') } } } } }, /actions\.merge\.allow: unknown key/],
    [{ user: { autonomy: { actions: { dispatch: { block: pkg('x') } } } } }, /actions\.dispatch\.block: must be a list of objects \{ "workflow": "<glob>" \}/],
    [{ user: { autonomy: { actions: { configEdits: { allow: [{ key: '' }] } } } } }, /actions\.configEdits\.allow: must be a list of objects \{ "key": "<glob>" \}/],
    [{ user: { autonomy: { actions: { dispatch: { allow: [{ workflow: 'Deploy.yml' }] } } } } }, /actions\.dispatch\.allow: must be a list of objects \{ "workflow": "<glob>" \}, each glob in lower case/],
  ] as [Files, RegExp][]) assert.throws(() => resolveConfig({ ...setup(files), repo: 'owner/repo' }), message);
  // ready: its entries name repo and label, each a glob, and match a thing that matches every field they name.
  const ready = scopes({ autonomy: { actions: { ready: { block: [{ repo: 'o/secret-*' }, { label: 'security', repo: 'o/*' }], allow: [{ repo: 'o/*' }] } } } }).ready;
  assert.deepEqual(ready.block, [{ repo: 'o/secret-*' }, { label: 'security', repo: 'o/*' }]);
  const thing = (repo: string, ...label: string[]) => ({ repo, label });
  assert.deepEqual([thing('o/a', 'bug'), thing('O/A', 'bug'), thing('o/secret-x', 'bug'), thing('o/a', 'bug', 'Security'), thing('p/a', 'bug'), { repo: null, label: ['bug'] }, { repo: 'o/a', label: null }].map((t) => inScope(ready, t)), [true, true, false, false, false, false, false]);
  assert.equal(inScope({ allow: [], block: [{ label: 'security' }] }, { repo: 'o/a', label: null }), false);
  assert.equal(inScope({ allow: [], block: [] }, { repo: null, label: null }), true);
  assert.throws(() => resolveConfig({ ...setup({ user: { autonomy: { actions: { ready: { block: [{ branch: 'x' }] } } } } }), repo: 'owner/repo' }), /actions\.ready\.block: must be a list of objects \{ "repo": "<glob>", "label": "<glob>" \} of one or more of these fields/);
  assert.throws(() => resolveConfig({ ...setup({ user: { autonomy: { actions: { ready: { allow: [{}] } } } } }), repo: 'owner/repo' }), /actions\.ready\.allow: must be a list of objects/);
  // The guard's answer for the ready label is the strictest of every context at the issue's class.
  const readyAt = (user: object) => resolveConfig({ ...setup({ user }), repo: 'owner/repo' }).readyAt;
  assert.deepEqual(readyAt({ autonomy: { level: 'full' }, repos: { 'o/x': { workMode: 'maintain', autonomy: { actions: { ready: { upTo: 'medium' } } } } } }), { low: 'notify', medium: 'notify', high: 'ask', critical: 'ask' });
  // The brief says removals are on only where the guard passes them: no entry asks, whatever this repository answers.
  const brief = (user: object) => configFacts(resolveConfig({ ...setup({ user }), repo: 'owner/repo' }), 'claude', { state: 'off', why: 'not read in this test' }, 'medium').split('\n').find((l) => l.startsWith('- autonomy.actions.removals: '));
  assert.match(brief({ autonomy: { level: 'full' }, repos: { 'owner/repo': { workMode: 'maintain' } } }) ?? '', /^- autonomy\.actions\.removals: on: /);
  assert.match(brief({ autonomy: { level: 'full' }, repos: { 'owner/repo': { workMode: 'maintain' }, 'o/x': { workMode: 'maintain', autonomy: { actions: { removals: 'ask' } } } } }) ?? '', /^- autonomy\.actions\.removals: off: /);
  for (const [files, message] of [
    [{ user: { autonomy: { actions: { merge: 'maybe' } } } }, /actions\.merge: must be "ask" or an object with upTo, one of low, medium, high, critical/],
    [{ user: { autonomy: { actions: { deploy: 'ask' } } } }, /actions\.deploy: unknown key/],
    [{ user: { autonomy: { levels: { full: { merge: 'ask' } } } } }, /levels\["full"\]: must be a name/],
    [{ user: { autonomy: { level: 'careful' } } }, /autonomy\.level: must be one of none, low, medium, high, full/],
    [{ user: { repos: { 'owner/repo': { workMode: 'maintain', autonomy: { level: 'careful' } } } } }, /repos\["owner\/repo"\]\.autonomy\.level: must be one of none, low, medium, high, full/],
    [{ project: { autonomy: { level: 'careful' } } }, /cedarloom\.json: autonomy\.level: must be one of none, low, medium, high/],
    [{ project: { autonomy: { levels } } }, /cedarloom\.json: autonomy\.levels: user config only/],
  ] as [Files, RegExp][]) assert.throws(() => resolveConfig({ ...setup(files), repo: 'owner/repo' }), message);
});

void test('config: pluginAgent is claude, codex, antigravity or copilot, in the user config only', () => {
  assert.equal(resolveConfig({ ...setup({ user: { pluginAgent: 'copilot' } }), repo: 'owner/repo' }).pluginAgent, 'copilot');
  for (const [files, message] of [
    [{ user: { pluginAgent: 'opencode' } }, /pluginAgent: must be one of claude, codex, antigravity, copilot/],
    [{ project: { pluginAgent: 'codex' } }, /cedarloom\.json: pluginAgent: user-only/],
  ] as [Files, RegExp][]) assert.throws(() => resolveConfig({ ...setup(files), repo: 'owner/repo' }), message);
});

void test('config: usage.lines sets an agent\'s 5-hour and weekly lines from 1 to 100, each 90 and 95 by default, in the user config only', () => {
  assert.deepEqual(resolveConfig({ ...setup({ user: { usage: { lines: { codex: { fiveHour: 80 } } } } }), repo: 'owner/repo' }).usage.lines, {
    claude: { fiveHour: 90, weekly: 95, layer: 'default' }, codex: { fiveHour: 80, weekly: 95, layer: 'user' }, antigravity: { fiveHour: 90, weekly: 95, layer: 'default' }, opencode: { fiveHour: 90, weekly: 95, layer: 'default' }, copilot: { fiveHour: 90, weekly: 95, layer: 'default' },
  });
  for (const [files, message] of [
    [{ user: { usage: { lines: { gemini: { fiveHour: 80 } } } } }, /usage\.lines\.gemini: unknown key, expected one of claude, codex, antigravity, opencode/],
    [{ user: { usage: { lines: { codex: { monthly: 80 } } } } }, /usage\.lines\.codex\.monthly: unknown key/],
    ...[0, 100.5, '90'].map((pct) => [{ user: { usage: { lines: { claude: { weekly: pct } } } } }, /usage\.lines\.claude\.weekly: must be a percent from 1 to 100/]),
    [{ user: { usage: { enabled: false } } }, /usage\.enabled: unknown key, expected one of lines/],
    [{ project: { usage: { lines: {} } } }, /cedarloom\.json: usage: user-only/],
  ] as [Files, RegExp][]) assert.throws(() => resolveConfig({ ...setup(files), repo: 'owner/repo' }), message);
});

void test('config: notify.ntfy and notify.heartbeat name a file or a command, an address is refused without being shown, and containerEngine is an engine the machine checks know, in the user config only', () => {
  assert.doesNotThrow(() => resolveConfig({ ...setup({ user: { notify: { ntfy: { file: '/secrets/ntfy-topic' }, heartbeat: { command: ['/usr/bin/security', 'find-generic-password', '-w'] }, providers: ['chat/post'] }, containerEngine: 'podman' } }), repo: 'owner/repo' }));
  for (const [files, message] of [
    [{ user: { notify: { email: 'a@b.c' } } }, /notify\.email: unknown key, expected one of ntfy, chat, heartbeat, command, providers/],
    ...[['slack'], ['chat/post', 'chat/post'], 'chat/post'].map((providers) => [{ user: { notify: { providers } } }, /notify\.providers: must be a list of <extension id>\/<provider>, each once/]),
    [{ project: { notify: { ntfy: { file: '/secrets/ntfy-topic' } } } }, /cedarloom\.json: notify: user-only/],
    [{ user: { containerEngine: 'kubectl' } }, /containerEngine: must be "podman" or "docker"/],
    [{ project: { containerEngine: 'podman' } }, /cedarloom\.json: containerEngine: user-only/],
  ] as [Files, RegExp][]) assert.throws(() => resolveConfig({ ...setup(files), repo: 'owner/repo' }), message);
  assert.doesNotThrow(() => resolveConfig({ ...setup({ user: { notify: { chat: [{ service: 'slack', file: '/secrets/slack' }, { service: 'google-chat', command: ['/usr/bin/security', '-w'] }] } } }), repo: 'owner/repo' }));
  const address = 'https://ntfy.sh/cl-3f9a1c7e5b2d4086';
  for (const chat of [address, { service: 'irc', file: '/secrets/irc' }, { service: address, file: '/secrets/slack' }, { service: 'slack' }, { service: 'slack', file: address }, { service: 'slack', url: address }, { service: 'slack', file: '/secrets/slack', command: ['/bin/cat'] }]) {
    assert.throws(() => resolveConfig({ ...setup({ user: { notify: { chat: [chat] } } }), repo: 'owner/repo' }), (e: Error) => {
      assert.ok(e.message.includes('notify.chat[0]: must be { "service": "<slack | discord | teams | google-chat>" } with "file"'), e.message);
      assert.ok(!e.message.includes('cl-3f9a1c7e5b2d4086'), e.message);
      return true;
    });
  }
  for (const key of ['ntfy', 'heartbeat']) for (const value of [address, { file: address }, { command: address }, { command: [address] }, { url: address }, { file: '/secrets/topic', command: ['/bin/cat'] }, {}, null]) {
    assert.throws(() => resolveConfig({ ...setup({ user: { notify: { [key]: value } } }), repo: 'owner/repo' }), (e: Error) => {
      assert.ok(e.message.includes(`notify.${key}: must be { "file": "<absolute path>" } or { "command": ["<absolute program>", "<arg>", ...] }`), e.message);
      assert.ok(!e.message.includes('cl-3f9a1c7e5b2d4086'), e.message);
      return true;
    });
  }
});

void test('config: a project config\'s deeply nested unknown key loads as an ignored one', () => {
  const at = setup({});
  // As text: JSON.stringify runs out of stack on this depth on Node.js 22.
  writeFileSync(join(at.project, 'cedarloom.json'), `{ "models": { "review": [[{ "agent": "claude", "model": "haiku", "effort": "medium" }]], "x": ${'['.repeat(5000)}${']'.repeat(5000)} } }`);
  assert.deepEqual(resolveConfig({ ...at, repo: 'owner/repo' }).ignored, ['models.x']);
});

void test('config: modelServers maps an OpenCode provider id to an extension\'s model server, in the user config only', () => {
  assert.deepEqual(resolveConfig({ ...setup({ user: { modelServers: { gpu: 'gpu-ext/vllm' } } }), repo: 'owner/repo' }).modelServers, { gpu: 'gpu-ext/vllm' });
  for (const [files, message] of [
    [{ user: { modelServers: { 'GPU 1': 'gpu-ext/vllm' } } }, /modelServers: .*GPU 1.* is no OpenCode provider id/],
    [{ user: { modelServers: { gpu: 'gpu-ext/vllm/x' } } }, /modelServers\.gpu: must be a model server of an approved extension/],
    [{ user: { modelServers: ['gpu-ext/vllm'] } }, /modelServers: must map an OpenCode provider id/],
    [{ project: { modelServers: { gpu: 'gpu-ext/vllm' } } }, /cedarloom\.json: modelServers: user-only/],
  ] as [Files, RegExp][]) assert.throws(() => resolveConfig({ ...setup(files), repo: 'owner/repo' }), message);
});

void test('config: a setting that can never do what it says is refused with its reason', () => {
  const gpu = candidate('opencode', 'gpu/Qwen/Qwen3.8-27B-FP8'), hosted = candidate('opencode', 'lab/Qwen/Qwen3.8-27B-FP8');
  const served = (build: unknown) => ({ modelServers: { gpu: 'gpu-ext/vllm' }, models: { build } });
  const gates = (set: object) => ({ flow: { gates: set } });
  const at = (files: Files) => ({ ...setup(files), repo: 'owner/repo' });
  for (const files of [
    { user: gates({ review: 'high', securityReview: 'high' }) }, { user: gates({ review: 'never', securityReview: 'never' }) },
    // One layer's gates are read with the others': the section starts the reviews its owner's config turns off.
    { user: { ...gates({ review: 'never' }), repos: { 'owner/repo': gates({ review: 'critical' }) } } },
    { user: gates({ review: 'high' }), project: gates({ review: 'low', securityReview: 'low' }) },
    { user: served({ low: [gpu], medium: [gpu, hosted], high: [hosted] }) }, { user: { models: { build: [gpu] } } },
    { user: { sandbox: 'docker', containerEngine: 'docker' } }, { user: { sandbox: 'srt', agents: ['claude'], containerEngine: 'podman' } },
    { user: { branchRules: { mergeMethods: ['rebase', 'squash'] } } }, { user: { branchRules: { mergeMethods: false } } },
    { user: { app: { usageNearPoints: 99, failedTaskHours: 8760 } } },
  ] as Files[]) assert.doesNotThrow(() => resolveConfig(at(files)), JSON.stringify(files));
  const never = (path: string, models = 'models') => `${path}: runs on modelServers.gpu, and high and critical work never runs on a model server: list it in ${models}.build.low and ${models}.build.medium only`;
  const clash = (security: string, review: string) => `flow.gates: securityReview starts at ${security} and review at ${review}, and no security review runs where no review does: set securityReview to ${review}, or review to ${security}`;
  const local = 'repos["owner/repo"].';
  for (const [files, message, file] of [
    [{ user: gates({ review: 'high', securityReview: 'medium' }) }, clash('medium', 'high')],
    // The default security review counts.
    [{ user: gates({ review: 'never' }) }, clash('critical', 'never')],
    [{ user: { ...gates({ securityReview: 'medium' }), repos: { 'owner/repo': gates({ review: 'high' }) } } }, `${local}${clash('medium', 'high')}`],
    [{ user: gates({ review: 'high' }), project: gates({ securityReview: 'low' }) }, clash('low', 'high'), 'project'],
    [{ user: served({ high: [gpu] }) }, never('models.build.high[0]')],
    [{ user: served({ critical: [hosted, gpu] }) }, never('models.build.critical[1]')],
    // A list for every class is high and critical work's too.
    [{ user: served([gpu, hosted]) }, never('models.build[0]')],
    [{ user: { ...served([hosted]), repos: { 'owner/repo': { models: { build: { high: [gpu] } } } } } }, never(`${local}models.build.high[0]`, `${local}models`)],
    [{ user: { sandbox: 'docker', containerEngine: 'podman' } }, 'containerEngine: the machine checks would watch podman, and sandbox runs the workers on docker: set containerEngine to docker, or sandbox to podman'],
    [{ user: { branchRules: { mergeMethods: ['merge', 'rebase'] } } }, 'branchRules.mergeMethods: CedarLoom merges by squash only, so a list without squash holds every merge: add squash, or remove branchRules.mergeMethods'],
    [{ project: { branchRules: { mergeMethods: ['rebase'] } } }, 'branchRules.mergeMethods: CedarLoom merges by squash only, so a list without squash holds every merge: add squash, or remove branchRules.mergeMethods', 'project'],
    [{ user: { app: { usageNearPoints: 100 } } }, 'app.usageNearPoints: must be a whole number from 1 to 99: from 100 on, every account shows amber at any use'],
    [{ user: { app: { failedTaskHours: 8761 } } }, 'app.failedTaskHours: must be a whole number from 1 to 8760, as the watcher keeps its task records for a year at most'],
  ] as [Files, string, string?][]) {
    assert.throws(() => resolveConfig(at(files)), (e) => refusal(e).file === (file ?? 'user') && refusal(e).message.endsWith(`cedarloom.json: ${message}`) && !refusal(e).message.includes('\n'), message);
  }
});

void test('config: project notify command refused; the user config takes it with the program by its absolute path', () => {
  assert.doesNotThrow(() => resolveConfig({ ...setup({ user: { notify: { command: ['/usr/local/bin/apprise', '-vv'] } } }), repo: 'owner/repo' }));
  for (const [files, message] of [
    [{ project: { notify: { command: ['/usr/local/bin/apprise'] } } }, /cedarloom\.json: notify: user-only/],
    ...[['apprise'], [], ['/usr/bin/curl', ''], '/usr/bin/curl', [7]].map((command) => [{ user: { notify: { command } } }, /notify\.command: must be a list of non-empty strings, the absolute path of the program first/]),
  ] as [Files, RegExp][]) assert.throws(() => resolveConfig({ ...setup(files), repo: 'owner/repo' }), message);
});

void test('config: --json names each instruction layer the working rules hook adds, with its file, size and the room after it, and the error that keeps one out', () => {
  const at = setup({ user: {} }), config = join(at.env.XDG_CONFIG_HOME, 'cedarloom');
  const org = join(config, 'rules', 'org.md'), local = join(config, 'rules', 'local.md'), missing = join(config, 'rules', 'missing.md');
  mkdirSync(join(config, 'rules'));
  writeFileSync(org, 'Org rule.\n');
  const print = (extra: string, ...options: string[]) => {
    writeFileSync(join(config, 'cedarloom.json'), JSON.stringify({ rules: { extra }, repos: { 'owner/repo': { rules: { extra: local } } } }));
    const json = spawnSync(process.execPath, [script, ...options, '--repo', 'owner/repo', '--json'], { encoding: 'utf8', env: { ...process.env, ...at.env } });
    assert.equal(json.status, 0, json.stderr);
    return JSON.parse(json.stdout);
  };
  writeFileSync(local, 'Größe.\n');
  const { instructions: [rules, first, second], instructionLimit } = print(org);
  assert.equal(instructionLimit, 9500);
  assert.deepEqual([rules.name, rules.file, rules.bytes + rules.room], ['working rules', fileURLToPath(new URL('../../../plugins/cedarloom/instructions/global.md', import.meta.url)), 9499]);
  // Each file also takes its heading, and the local one a line break before it.
  assert.deepEqual(first, { name: 'organization', file: org, bytes: 10, room: rules.room - 32 });
  assert.deepEqual(second, { name: 'local', file: local, bytes: 9, room: first.room - 25 });
  writeFileSync(local, 'x'.repeat(9500));
  const [, broken, long] = print(missing).instructions;
  assert.deepEqual({ ...broken, error: undefined }, { name: 'organization', file: missing, error: undefined });
  assert.ok(broken.error.includes('ENOENT'), broken.error);
  assert.deepEqual({ ...long, error: undefined }, { name: 'local', file: local, bytes: 9500, room: 0, error: undefined });
  assert.match(long.error, /has 9500 bytes, more than the/);
  // A file checked in the user config's place names its own rules files.
  const checked = join(at.project, 'checked.json');
  writeFileSync(checked, JSON.stringify({ rules: { extra: org } }));
  assert.deepEqual(print(missing, '--user', checked).instructions.slice(1), [first]);
});

void test('config: sandboxNetwork names the network of a container sandbox alone, user-only', () => {
  assert.deepEqual([resolveConfig(setup({ user: {} })).sandboxNetwork, resolveConfig(setup({ user: { sandbox: 'podman', sandboxNetwork: 'none' } })).sandboxNetwork], [null, 'none']);
  const nameRule = /sandboxNetwork: must be the name of an engine network, as none, of letters, digits, \., _ and -/;
  const boxRule = /sandboxNetwork: only a worker in a container sandbox \(podman, docker\) joins this network/;
  for (const [user, message] of [
    [{ sandbox: 'podman', sandboxNetwork: '' }, nameRule],
    [{ sandbox: 'podman', sandboxNetwork: '--privileged' }, nameRule],
    [{ sandbox: 'podman', sandboxNetwork: 'a,b' }, nameRule],
    [{ sandbox: 'podman', sandboxNetwork: ['none'] }, nameRule],
    [{ sandboxNetwork: 'none' }, boxRule],
    [{ sandbox: 'srt', sandboxNetwork: 'none' }, boxRule],
  ] as const) assert.throws(() => resolveConfig(setup({ user })), message);
  assert.throws(() => resolveConfig(setup({ project: { sandboxNetwork: 'none' } })), /sandboxNetwork: user-only, set it in the user config/);
});

void test('config: sandboxRuntime names the runtime of a container sandbox alone, user-only and the owner\'s', () => {
  assert.deepEqual([resolveConfig(setup({ user: {} })).sandboxRuntime, resolveConfig(setup({ user: { sandbox: 'docker', sandboxRuntime: 'runsc' } })).sandboxRuntime], [null, 'runsc']);
  const nameRule = /sandboxRuntime: must be the name of a runtime the engine knows, as runsc, of letters, digits, \., _ and -/;
  const boxRule = /sandboxRuntime: only a worker in a container sandbox \(podman, docker\) runs under this runtime/;
  for (const [user, message] of [
    [{ sandbox: 'podman', sandboxRuntime: '' }, nameRule],
    [{ sandbox: 'podman', sandboxRuntime: '--privileged' }, nameRule],
    [{ sandbox: 'podman', sandboxRuntime: '/usr/local/bin/runsc' }, nameRule],
    [{ sandbox: 'podman', sandboxRuntime: null }, nameRule],
    [{ sandboxRuntime: 'runsc' }, boxRule],
    [{ sandbox: 'srt', sandboxRuntime: 'runsc' }, boxRule],
  ] as const) assert.throws(() => resolveConfig(setup({ user })), message);
  assert.throws(() => resolveConfig(setup({ project: { sandboxRuntime: 'runsc' } })), /sandboxRuntime: user-only, set it in the user config/);
  assert.equal(ownerSetting(['sandboxRuntime']), true);
});

void test('config: sandbox config refusals', (t) => {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
  t.after(() => Object.defineProperty(process, 'platform', platform));
  const on = (name: string) => Object.defineProperty(process, 'platform', { ...platform, value: name });
  on('darwin');
  assert.equal(resolveConfig(setup({ user: {} })).sandbox, 'none');
  assert.deepEqual([resolveConfig(setup({ user: {} })).sandboxDomains, resolveConfig(setup({ user: { sandbox: 'srt', sandboxDomains: ['models.example.com', '*.example.org'] } })).sandboxDomains], [[], ['models.example.com', '*.example.org']]);
  assert.equal(resolveConfig(setup({ user: { sandbox: 'srt' } })).sandbox, 'srt');
  const domainRule = /sandboxDomains: must be a non-empty list of host names, as api\.example\.com or \*\.example\.com, with no scheme, port or path; leave it out for the open network/;
  for (const [user, message] of [
    [{ sandbox: 'srt', session: 'orca' }, /sandbox: srt runs the plain session provider's workers only, and session is orca/],
    [{ sandbox: 'srt', session: 'terminal' }, /sandbox: srt holds a terminal session's worker on Linux only, as on darwin it would reach every terminal of the user: use session plain for a sandboxed worker there, and session is terminal/],
    [{ sandbox: 'podman', session: 'terminal' }, /sandbox: podman runs the plain session provider's workers only, and the terminal one's under srt on Linux, and session is terminal/],
    [{ sandbox: 'bwrap' }, /sandbox: must be one of none, srt, podman, docker$/],
    [{ sandbox: 'srt', agents: ['codex'] }, /sandbox: srt runs Claude Code workers only, and agents holds no claude/],
    ...['https://example.com', 'example.com/path', 'example.com:443', '127.0.0.1', '*', 'localhost', ''].map((domain) => [{ sandboxDomains: [domain] }, domainRule]),
    [{ sandboxDomains: 'example.com' }, domainRule],
    // An empty list would open the network it seems to close; a list without srt holds no worker to it.
    [{ sandbox: 'srt', sandboxDomains: [] }, domainRule],
    [{ sandboxDomains: ['example.com'] }, /sandboxDomains: only a worker with sandbox "srt" is held to these hosts/],
    [{ sandbox: 'none', sandboxDomains: ['example.com'] }, /sandboxDomains: only a worker with sandbox "srt" is held to these hosts/],
  ] as [Files, RegExp][]) assert.throws(() => resolveConfig(setup({ user })), message);
  assert.throws(() => resolveConfig(setup({ project: { sandboxDomains: ['example.com'] } })), /sandboxDomains: user-only, set it in the user config/);
  on('linux');
  assert.equal(resolveConfig(setup({ user: { sandbox: 'srt' } })).sandbox, 'srt');
  assert.equal(resolveConfig(setup({ user: { sandbox: 'srt', session: 'terminal' } })).sandbox, 'srt');
  on('win32');
  assert.throws(() => resolveConfig(setup({ user: { sandbox: 'srt' } })), /sandbox: srt runs workers on macOS and Linux only, and this machine runs win32/);
  assert.equal(resolveConfig(setup({ user: { sandbox: 'none', session: 'orca' } })).sandbox, 'none');
});

void test('config: agent credential keys: workers.codexToken is a user-only secret named by a file or a program, and an inline value is refused without showing it', () => {
  assert.deepEqual(resolveConfig(setup({ user: { workers: { codexToken: { command: ['/usr/bin/op', 'read', 'op://v/codex'] } } } })).workers.codexToken, { command: ['/usr/bin/op', 'read', 'op://v/codex'] });
  assert.throws(() => resolveConfig(setup({ user: { workers: { codexToken: 'sk-test-codex-XYZ' } } })), (thrown) => {
    const e = refusal(thrown);
    assert.match(e.message, /workers\.codexToken/);
    assert.equal(e.message.includes('sk-test-codex-XYZ'), false);
    return true;
  });
  assert.throws(() => resolveConfig(setup({ project: { workers: { codexToken: { file: '/s/codex' } } } })), /workers: user-only, set it in the user config/);
  // workers.antigravityToken, an Antigravity worker's Gemini API key, the same way.
  assert.deepEqual(resolveConfig(setup({ user: { workers: { antigravityToken: { file: '/s/gemini' } } } })).workers.antigravityToken, { file: '/s/gemini' });
  assert.throws(() => resolveConfig(setup({ user: { workers: { antigravityToken: 'test-gemini-key-XYZ' } } })), (thrown) => {
    const e = refusal(thrown);
    assert.match(e.message, /workers\.antigravityToken/);
    assert.equal(e.message.includes('test-gemini-key-XYZ'), false);
    return true;
  });
  assert.throws(() => resolveConfig(setup({ project: { workers: { antigravityToken: { file: '/s/gemini' } } } })), /workers: user-only, set it in the user config/);
  // config show marks workers.antigravityToken experimental when set, not when unset, and --schema notes it.
  const setEnv = setup({ user: { workers: { antigravityToken: { file: '/s/gemini' } } } });
  const shownSet = spawnSync(process.execPath, [script, setEnv.project], { env: { ...process.env, ...setEnv.env }, encoding: 'utf8' });
  assert.equal(shownSet.status, 0, shownSet.stderr);
  assert.match(shownSet.stdout, /^workers\.antigravityToken: file \/s\/gemini \(experimental\)$/m);
  const unsetEnv = setup({ user: {} });
  const shownUnset = spawnSync(process.execPath, [script, unsetEnv.project], { env: { ...process.env, ...unsetEnv.env }, encoding: 'utf8' });
  assert.equal(shownUnset.status, 0, shownUnset.stderr);
  assert.match(shownUnset.stdout, /^workers\.antigravityToken: not set$/m);
  const schemaOut = spawnSync(process.execPath, [script, '--schema'], { encoding: 'utf8' });
  assert.equal(schemaOut.status, 0, schemaOut.stderr);
  const schema = JSON.parse(schemaOut.stdout);
  assert.match(schema.properties.workers.properties.antigravityToken.description, /experimental, untested live/);
  assert.match(schema.properties.sandbox.description, /experimental Antigravity workers/);
});

void test('config: a worker credential is named by an absolute file or an absolute program, and an inline value is refused without showing it', () => {
  const workers = { tokens: { github: { file: '/s/gh' } }, signingKey: { command: ['/usr/bin/op', 'read', 'op://v/key'] } };
  assert.deepEqual(resolveConfig(setup({ user: { workers } })).workers, { ...workers, models: {}, claudeToken: null, codexToken: null, antigravityToken: null });
  assert.throws(() => resolveConfig(setup({ user: { workers: { plugins: ['a@b'] } } })), /workers\.plugins: unknown key/);
  for (const bad of ['test-gh-token-XYZ', { file: 'test-gh-token-XYZ' }, { command: [] }, { command: ['test-gh-token-XYZ'] }, { file: '/s/gh', command: ['/bin/cat'] }]) {
    assert.throws(() => resolveConfig(setup({ user: { workers: { tokens: { github: bad } } } })), (thrown) => {
      const e = refusal(thrown);
      assert.match(e.message, /workers\.tokens\.github/, JSON.stringify(bad));
      assert.equal(e.message.includes('test-gh-token-XYZ'), false, JSON.stringify(bad));
      return true;
    });
  }
  // A token is named by a provider the registry lists.
  assert.throws(() => resolveConfig(setup({ user: { workers: { tokens: { bitbucket: { file: '/s/bb' } } } } })), /workers\.tokens\.bitbucket: unknown key, expected one of github/);
  // workers.tokens.github also accepts a GitHub App credential ({ app: { client, key } }).
  const appWorkers = { tokens: { github: { app: { client: 'Iv1.1234567890abcdef', key: { file: '/s/app.pem' } } } } };
  assert.deepEqual(resolveConfig(setup({ user: { workers: appWorkers } })).workers.tokens['github'], appWorkers.tokens.github);
  for (const badApp of [
    { app: { client: 'bad client with spaces', key: { file: '/s/app.pem' } } },
    { app: { client: 'Iv1.1234567890abcdef', key: '-----BEGIN RSA PRIVATE KEY-----' } },
    { app: { client: 'Iv1.1234567890abcdef', key: { file: 'relative.pem' } } },
  ]) {
    assert.throws(() => resolveConfig(setup({ user: { workers: { tokens: { github: badApp } } } })), /workers\.tokens\.github/);
  }
});

void test('config: a model route\'s key is named by a file or a program, an own endpoint\'s address stands beside it, and a key written into either is refused without showing it', () => {
  const key = 'sk-test-model-XYZ';
  const models = { openrouter: { file: '/s/or' }, mistral: { command: ['/usr/bin/op', 'read', 'op://v/mistral'] }, 'openai-compatible': { baseUrl: 'https://llm.example.com:8443/v1', file: '/s/own' } };
  const set = setup({ user: { workers: { models } } });
  assert.deepEqual(resolveConfig(set).workers.models, models);
  for (const baseUrl of ['http://10.0.0.5:8000/v1', 'http://localhost:8000']) assert.deepEqual(resolveConfig(setup({ user: { workers: { models: { 'openai-compatible': { baseUrl } } } } })).workers.models, { 'openai-compatible': { baseUrl } });
  assert.deepEqual(resolveConfig(setup({ user: { workers: { models: { 'openai-compatible': { baseUrl: 'http://[::1]:8000/v1', file: '/s/own' } } } } })).workers.models, { 'openai-compatible': { baseUrl: 'http://[::1]:8000/v1', file: '/s/own' } });
  const own = 'openai-compatible';
  for (const [route, bad] of [
    ['openrouter', key], ['openrouter', { key }], ['openrouter', { file: key }], ['openrouter', { command: [key] }], ['openrouter', { baseUrl: 'https://llm.example.com/v1', file: '/s/or' }],
    [own, key], [own, { file: '/s/own' }], [own, { baseUrl: 'https://llm.example.com/v1', key }], [own, { baseUrl: `https://${key}@llm.example.com/v1` }], [own, { baseUrl: `https://me:${key}@llm.example.com/v1`, file: '/s/own' }],
    [own, { baseUrl: `https://llm.example.com/v1?key=${key}` }], [own, { baseUrl: `https://llm.example.com/v1#${key}` }], [own, { baseUrl: 'http://llm.example.com/v1', file: '/s/own' }], [own, { baseUrl: 'http://localhost.example.com/v1', file: '/s/own' }], [own, { baseUrl: 'ftp://llm.example.com/v1' }],
  ] as const) {
    assert.throws(() => resolveConfig(setup({ user: { workers: { models: { [route]: bad } } } })), (thrown) => {
      const e = refusal(thrown);
      assert.ok(e.message.includes(`workers.models.${route}: must be`), `${JSON.stringify(bad)}: ${e.message}`);
      assert.equal(e.message.includes(key), false, JSON.stringify(bad));
      return true;
    });
  }
  assert.throws(() => resolveConfig(setup({ user: { workers: { models: { openai: { file: '/s/o' } } } } })), /workers\.models\.openai: unknown key, expected one of openrouter/);
  assert.throws(() => resolveConfig(setup({ project: { workers: { models } } })), /workers: user-only, set it in the user config/);
  // A command's arguments, which can hold a secret, are shown in neither output.
  for (const json of [[], ['--json']]) {
    const out = spawnSync(process.execPath, [script, set.project, ...json], { env: { ...process.env, ...set.env }, encoding: 'utf8' });
    assert.equal(out.status, 0, out.stderr);
    assert.match(out.stdout, /:8443\/v1/);
    assert.equal(out.stdout.includes('op://v/mistral'), false);
  }
});

void test('config: inside a sandbox the reviewer pick leaves out Codex and Antigravity, and the hook line says when none is left', (t) => {
  const window = (pct: number) => ({ pct, resetsAt: null });
  const read = (agents: Agent[]): AgentUsage[] => agents.map((agent) => ({ agent, reader: 'test', state: 'read', accounts: [{ agent, id: agent, active: true, disabled: false, status: 'ok', age: 0, five: window(agent === 'claude' ? 90 : 10), seven: window(0), models: {} }] }));
  const graded = resolveConfig(setup({ user: { agents: ['claude', 'codex'], models: { review: 'frontier' } } }));
  assert.equal(pickReviewer(reviewerAt(graded.models.review), 'claude', graded.grades, read, {})?.agent, 'codex');
  assert.equal(pickReviewer(reviewerAt(graded.models.review), 'claude', graded.grades, read, { CEDARLOOM_SANDBOX: 'srt' })?.agent, 'claude');
  const codexOnly = resolveConfig(setup({ user: { agents: ['claude', 'codex'], models: { review: [[candidate('codex', 'gpt-6.2-sol', 'high')]] } } }));
  assert.equal(pickReviewer(reviewerAt(codexOnly.models.review), 'claude', codexOnly.grades, read, { CEDARLOOM_SANDBOX: 'srt' }), null);
  // A Codex worker in a container reviews on Codex as its own subagent, which starts no sandbox.
  assert.equal(pickReviewer(reviewerAt(codexOnly.models.review), 'codex', codexOnly.grades, read, { CEDARLOOM_SANDBOX: 'podman' })?.agent, 'codex');
  const was = process.env['CEDARLOOM_SANDBOX'];
  t.after(() => { if (was === undefined) delete process.env['CEDARLOOM_SANDBOX']; else process.env['CEDARLOOM_SANDBOX'] = was; });
  process.env['CEDARLOOM_SANDBOX'] = 'srt';
  assert.match(modelLine(codexOnly, 'claude', read), /reviewers codex gpt-6\.2-sol high cannot run inside the sandbox/);
});

void test('config: project session refused, and the session of an entry resolves most specific first and prints in config show', () => {
  const user = {
    session: 'plain',
    owners: { acme: { workMode: 'maintain', session: 'orca' } }, repos: { 'acme/app': { path: '/srv/app' }, 'acme/cli': { path: '/srv/cli', session: 'terminal' }, 'other/lib': { path: '/srv/lib' }, 'other/custom': { path: '/srv/custom', session: 'cloud-ext/sandbox' } },
  };
  assert.equal(resolveConfig({ ...setup({ user }), repo: 'acme/app' }).session, 'orca');
  assert.equal(resolveConfig({ ...setup({ user }), repo: 'acme/cli' }).session, 'terminal');
  assert.equal(resolveConfig({ ...setup({ user }), repo: 'other/lib' }).session, 'plain');
  assert.equal(resolveConfig({ ...setup({ user }), repo: 'other/custom' }).session, 'cloud-ext/sandbox');
  assert.equal(resolveConfig({ ...setup({ user }), repo: 'acme/app' }).sources['session'], 'owner');

  // The project cedarloom.json and absolute paths still fail session validation.
  assert.throws(() => resolveConfig(setup({ user, project: { session: 'terminal' } })), /cedarloom\.json: session: user-only/);
  assert.throws(() => resolveConfig(setup({ user: { owners: { acme: { workMode: 'maintain', session: 'relative-provider' } } } })), /owners\["acme"\]\.session: must be one of/);
  assert.throws(() => resolveConfig(setup({ user: { repos: { 'other/custom': { path: '/srv/custom', session: '/opt/my-provider.mts' } } } })), /repos\["other\/custom"\]\.session: must be one of/);

  // config show prints the resolved session provider per watched repository, even when run inside a repository with an override.
  const { project, env } = setup({ user, origin: 'https://github.com/acme/app.git' });
  const shown = spawnSync(process.execPath, [script, project], { env: { ...process.env, ...env }, encoding: 'utf8' });
  assert.equal(shown.status, 0, shown.stderr);
  assert.match(shown.stdout, /^session: orca$/m);
  assert.match(shown.stdout, /^owners, watched: acme maintain session orca$/m);
  assert.match(shown.stdout, /^repos, watched: acme\/app session orca \/srv\/app, acme\/cli session terminal \/srv\/cli, other\/lib session plain \/srv\/lib, other\/custom session cloud-ext\/sandbox \/srv\/custom$/m);

  // config --schema allows <extension id>/<provider> and rejects absolute paths for session.
  const schemaOut = spawnSync(process.execPath, [script, '--schema'], { encoding: 'utf8' });
  assert.equal(schemaOut.status, 0, schemaOut.stderr);
  const schema = JSON.parse(schemaOut.stdout);
  const sessionPattern = new RegExp(schema.properties.session.anyOf[1].pattern);
  assert.equal(sessionPattern.test('cloud-ext/sandbox'), true);
  assert.equal(sessionPattern.test('/opt/my-provider.mts'), false);
  assert.equal(sessionPattern.test('con/sandbox'), false);
});

void test('config: flow gates from the user layer and the local section, field by field over the defaults, each named with its layer', () => {
  const at = setup({ user: { flow: { gates: { fixRounds: 3, recheck: { from: 'high' } }, followUps: 4 }, repos: { 'owner/repo': { flow: { gates: { recheck: { below: 'never' } } } } } }, origin: 'git@github.com:owner/repo.git' });
  const { flow, gates, sources } = resolveConfig(at);
  assert.deepEqual(gates, { review: 'low', recheck: { from: 'high', below: 'never' }, spec: 'critical', securityReview: 'critical', fixRounds: 3, criticalFixRounds: 2 });
  assert.equal(flow.followUps, 4);
  assert.deepEqual(['fixRounds', 'recheck.from', 'recheck.below', 'review'].map((key) => sources[`flow.gates.${key}`]), ['user', 'user', 'local', 'default']);
  assert.equal(sources['flow.followUps'], 'user');
  assert.equal(sources['flow'], undefined);
  assert.throws(() => resolveConfig(setup({ user: { flow: { gates: { fixRounds: 6 } } } })), /flow\.gates\.fixRounds: must be a whole number from 0 to 5/);
  assert.throws(() => resolveConfig(setup({ user: { flow: { gates: { recheck: { below: 'always' } } } } })), /flow\.gates\.recheck\.below: must be one of never, blocking/);
  assert.throws(() => resolveConfig(setup({ user: { flow: { gates: { review: 0 } } } })), /flow\.gates\.review: must be one of low, medium, high, critical, never/);
});

void test('config: flow.default is builtin/implement unless the user or local config names another shipped template; a project config cannot', () => {
  assert.deepEqual([resolveConfig(setup()).flow.default, resolveConfig(setup()).sources['flow.default']], ['builtin/implement', 'default']);
  const mine = resolveConfig(setup({ user: { flow: { default: 'builtin/shape' }, repos: { 'owner/repo': { flow: { default: 'builtin/implement-review' } } } }, origin: 'git@github.com:owner/repo.git' }));
  assert.deepEqual([mine.flow.default, mine.sources['flow.default']], ['builtin/implement-review', 'local']);
  assert.throws(() => resolveConfig(setup({ user: { flow: { default: 'mine' } } })), /flow\.default: must be a shipped flow template: /);
  assert.throws(() => resolveConfig(setup({ project: { flow: { default: 'mine' } } })), /cedarloom\.json: flow\.default: set it in the user or local config/);
});

void test('config: flow batch config: off by default, set by the user, owner or local config, one flow or one per class, soft never past hard; a project config cannot', () => {
  const off = resolveConfig(setup());
  assert.equal(off.flow.batch.enabled, false);
  assert.equal(off.sources['flow.batch.enabled'], 'default');
  // A batch follows the flow.default of the layers, each class until a layer names its flow.
  const shaped = resolveConfig(setup({ user: { flow: { default: 'builtin/shape', batch: { flow: { high: 'builtin/implement-review' } } } } }));
  assert.deepEqual(shaped.flow.batch.flow, { low: 'builtin/shape', medium: 'builtin/shape', high: 'builtin/implement-review' });
  // A batch of a class one of the owner's rules picks for by the class alone follows that rule, unless the trigger implement names its flow.
  const select = [{ when: { labels: ['docs'] }, template: 'docs' }, { when: { risk: ['high', 'critical'] }, template: 'builtin/implement-review' }];
  assert.deepEqual(resolveConfig(setup({ user: { flow: { select } } })).flow.batch.flow, { low: 'builtin/implement', medium: 'builtin/implement', high: 'builtin/implement-review' });
  assert.equal(resolveConfig(setup({ user: { flow: { select, triggers: { implement: { flow: 'builtin/implement' } } } } })).flow.batch.flow.high, 'builtin/implement');
  assert.equal(resolveConfig(setup({ project: { flow: { select } } })).flow.batch.flow.high, 'builtin/implement');
  const mine = resolveConfig(setup({ user: { flow: { batch: { enabled: true, flow: 'builtin/shape', issues: 8, softFiles: 40 } }, repos: { 'owner/repo': { flow: { batch: { flow: { high: 'builtin/implement-review' }, hardFiles: 30 } } } } }, origin: 'git@github.com:owner/repo.git' }));
  assert.deepEqual(mine.flow.batch, { enabled: true, flow: { low: 'builtin/shape', medium: 'builtin/shape', high: 'builtin/implement-review' }, issues: 8, softFiles: 30, hardFiles: 30 });
  assert.deepEqual([mine.sources['flow.batch.enabled'], mine.sources['flow.batch.flow'], mine.sources['flow.batch.hardFiles'], mine.sources['flow.batch.softFiles']], ['user', 'local', 'local', 'user']);
  assert.throws(() => resolveConfig(setup({ user: { flow: { batch: { issues: 1 } } } })), /flow\.batch\.issues: must be a whole number from 2 to 20/);
  assert.throws(() => resolveConfig(setup({ user: { flow: { batch: { softFiles: 90, hardFiles: 50 } } } })), /flow\.batch\.softFiles: must not be more than hardFiles/);
  assert.throws(() => resolveConfig(setup({ user: { flow: { batch: { flow: { critical: 'builtin/implement-review' } } } } })), /flow\.batch\.flow\.critical: unknown key/);
  assert.throws(() => resolveConfig(setup({ user: { flow: { batch: { flow: 'Not A Flow' } } } })), /flow\.batch\.flow: must be a flow id/);
  assert.throws(() => resolveConfig(setup({ project: { flow: { batch: { enabled: true } } } })), /cedarloom\.json: flow\.batch: set it in the user or local config/);
});

// The rule every config ends with: critical work keeps the Implement with review flow.

void test('config: flow.select takes the rules of every layer, the later layer\'s first, and refuses a malformed rule in any layer and a project rule\'s step', () => {
  const at = setup({
    user: { flow: { select: [{ '//': 'releases', when: { '//': 'only', risk: ['critical'] }, template: 'builtin/implement-review' }] }, repos: { 'owner/repo': { flow: { select: [{ when: { labels: [' Docs ', 'docs'] }, template: 'docs', step: 'write' }] } } } },
    project: { flow: { select: [{ when: { paths: ['src/**'] }, template: 'strict' }] } },
    origin: 'git@github.com:owner/repo.git',
  });
  assert.deepEqual(resolveConfig(at).flow.select, [
    { when: { paths: ['src/**'] }, template: 'strict', layer: 'project' },
    { when: { labels: ['docs'] }, template: 'docs', step: 'write', layer: 'local' },
    { when: { risk: ['critical'] }, template: 'builtin/implement-review', layer: 'user' },
  ]);
  assert.deepEqual(resolveConfig(setup()).flow.select, []);
  const refused: [select: unknown, error: RegExp][] = [
    [{}, /flow\.select: must be a list/],
    [[{ when: { risk: ['urgent'] }, template: 'mine' }], /flow\.select\[0\]\.when\.risk:/],
    [[{ when: {}, template: 'Mine' }], /flow\.select\[0\]\.template:/],
    [[{ when: {}, template: 'mine', step: 'Write' }], /flow\.select\[0\]\.step:/],
    [[{ when: { paths: ['/src'] }, template: 'mine' }], /flow\.select\[0\]\.when\.paths:/],
    [[{ when: { labels: [] }, template: 'mine' }], /flow\.select\[0\]\.when\.labels:/],
    [[{ when: { repo: ['acme'] }, template: 'mine' }], /flow\.select\[0\]\.when\.repo:/],
    [[{ template: 'mine' }], /flow\.select\[0\]\.when:/],
  ];
  for (const [select, error] of refused) {
    assert.throws(() => resolveConfig(setup({ user: { flow: { select } } })), error, JSON.stringify(select));
    assert.throws(() => resolveConfig(setup({ project: { flow: { select } } })), error, JSON.stringify(select));
  }
  // An unknown key refuses the user's file; in a project file it is a newer version's, set aside with its rule, which may narrow it.
  const branch = [{ when: { branch: ['main'] }, template: 'mine' }, { priority: 1, when: {}, template: 'mine' }, { when: { '//': 'all' }, template: 'other' }];
  assert.throws(() => resolveConfig(setup({ user: { flow: { select: branch } } })), /flow\.select\[0\]\.when\.branch: unknown key/);
  assert.deepEqual(resolveConfig(setup({ project: { flow: { select: branch } } })).flow.select, [{ when: {}, template: 'other', layer: 'project' }]);
  // A repository never picks the step a run starts at.
  assert.throws(() => resolveConfig(setup({ project: { flow: { select: [{ when: {}, template: 'mine', step: 'write' }] } } })), /flow\.select\[0\]\.step: only the user's or local config/);
  // Nor an extension's flow, which the owner's own configs may pick.
  const outside = { flow: { select: [{ when: {}, template: 'acme/clean' }] } };
  assert.throws(() => resolveConfig(setup({ project: outside })), /flow\.select\[0\]\.template: only the user's, owner's or local config/);
  assert.equal(resolveConfig(setup({ user: outside })).flow.select[0]?.template, 'acme/clean');
});

void test('config: recheckShare tighten only: a project config may lower flow.recheckShare, never raise it', () => {
  const lower = resolveConfig(setup({ project: { flow: { recheckShare: 0.1 } } }));
  assert.deepEqual([lower.flow.recheckShare, lower.sources['flow.recheckShare']], [0.1, 'project']);
  assert.equal(resolveConfig(setup({ user: { flow: { recheckShare: 0.5 } } })).flow.recheckShare, 0.5);
  for (const [files, message] of [
    [{ project: { flow: { recheckShare: 0.5 } } }, /cedarloom\.json: flow\.recheckShare: 0\.5 is looser than 0\.25 from the layers before it; a project config may only lower it/],
    [{ user: { flow: { recheckShare: 0.1 } }, project: { flow: { recheckShare: 0.2 } } }, /flow\.recheckShare: 0\.2 is looser than 0\.1/],
    [{ project: { flow: { recheckShare: 2 } } }, /flow\.recheckShare: must be a number from 0 to 1/],
  ] as [Files, RegExp][]) assert.throws(() => resolveConfig(setup(files)), (e) => refusal(e).file === 'project' && message.test(refusal(e).message), JSON.stringify(files));
});

void test('config: project flow only tightens: against the layers before it, a looser gate or a higher follow-up cap refuses the file', () => {
  const tighter = resolveConfig(setup({ project: { flow: { gates: { recheck: { from: 'medium' }, spec: 'medium', criticalFixRounds: 3 }, followUps: 1 } } }));
  assert.deepEqual([tighter.gates, tighter.flow.followUps], [{ review: 'low', recheck: { from: 'medium', below: 'blocking' }, spec: 'medium', securityReview: 'critical', fixRounds: 1, criticalFixRounds: 3 }, 1]);
  assert.equal(tighter.sources['flow.followUps'], 'project');
  // An equal value is no loosening.
  assert.equal(resolveConfig(setup({ user: { flow: { followUps: 1 } }, project: { flow: { followUps: 1 } } })).flow.followUps, 1);
  for (const [files, message] of [
    [{ project: { flow: { followUps: 3 } } }, /cedarloom\.json: flow\.followUps: 3 is looser than 2 from the layers before it; a project config may only lower it/],
    [{ project: { flow: { gates: { recheck: { from: 'never' } } } } }, /flow\.gates\.recheck\.from: never is looser than critical/],
    [{ project: { flow: { gates: { recheck: { below: 'never' } } } } }, /flow\.gates\.recheck\.below: never is looser than blocking/],
    [{ project: { flow: { gates: { spec: 'never' } } } }, /flow\.gates\.spec: never is looser than critical/],
    [{ project: { flow: { gates: { review: 'high' } } } }, /flow\.gates\.review: high is looser than low/],
    [{ project: { flow: { gates: { criticalFixRounds: 1 } } } }, /flow\.gates\.criticalFixRounds: 1 is looser than 2 from the layers before it; a project config may only raise it/],
    // The value in force is refused too.
    [{ project: { flow: { gates: { fixRounds: 1 } } } }, /flow\.gates\.fixRounds: set it in the user or local config/],
    // Against a user value stricter than the default.
    [{ user: { flow: { followUps: 1 } }, project: { flow: { followUps: 2 } } }, /flow\.followUps: 2 is looser than 1 from the layers before it/],
    [{ user: { flow: { gates: { recheck: { from: 'medium' } } } }, project: { flow: { gates: { recheck: { from: 'high' } } } } }, /flow\.gates\.recheck\.from: high is looser than medium/],
  ] as [Files, RegExp][]) assert.throws(() => resolveConfig(setup(files)), (e) => refusal(e).file === 'project' && message.test(refusal(e).message), JSON.stringify(files));
});

void test('config: gate.before steps from every layer in order, each with its layer; followUp.conflict from the project config alone', () => {
  const at = setup({ user: { flow: { points: { gate: { before: [{ run: ['oxlint'], files: ['*.mts'] }] } } }, repos: { 'owner/repo': { flow: { points: { gate: { before: [{ run: ['prettier', '--write'] }] } } } } } },
    project: { flow: { points: { gate: { before: [{ '//': 'unused exports', run: ['knip'] }] }, followUp: { conflict: { steps: [{ container: 'pnpm install --lockfile-only' }], gate: { container: 'pnpm test' } } } } } }, origin: 'git@github.com:owner/repo.git' });
  const { points } = resolveConfig(at).flow;
  assert.deepEqual(points.gate.before, [{ run: ['oxlint'], files: ['*.mts'], layer: 'user' }, { run: ['prettier', '--write'], layer: 'local' }, { run: ['knip'], layer: 'project' }]);
  assert.deepEqual(points.followUp.conflict, { steps: [{ container: 'pnpm install --lockfile-only' }], gate: { container: 'pnpm test' }, layer: 'project' });
  const merge = resolveConfig(setup({ user: { flow: { points: { merge: { before: [{ run: ['licenses', '--all'], atNever: 'merge' }] } } } }, project: { flow: { points: { merge: { before: [{ ext: 'acme/check' }] } } } } })).flow.points.merge.before;
  assert.deepEqual(merge, [{ run: ['licenses', '--all'], layer: 'user', atNever: 'merge' }, { ext: 'acme/check', layer: 'project', atNever: 'hold' }]);
  const review = resolveConfig(setup({ user: { flow: { points: { review: { findings: [{ ext: 'acme/hazards' }] } } } }, project: { flow: { points: { review: { before: [{ run: ['ticket-context'] }], findings: [{ run: ['auth-hazards', '--strict'] }] } } } } })).flow.points.review;
  assert.deepEqual(review, { before: [{ run: ['ticket-context'], layer: 'project' }], findings: [{ ext: 'acme/hazards', layer: 'user' }, { run: ['auth-hazards', '--strict'], layer: 'project' }] });
  const both = { flow: { points: { ready: { before: [{ ext: 'acme/check' }] } } } };
  assert.deepEqual(resolveConfig(setup({ user: both, project: both })).flow.points.ready.before, [{ ext: 'acme/check', layer: 'project' }], 'a step both configs hold runs once');
  assert.deepEqual(resolveConfig(setup({})).flow.points, { ready: { before: [] }, gate: { before: [] }, followUp: { conflict: null, redCi: [], redCiFix: [], conflictFix: [] }, merge: { before: [] }, review: { before: [], findings: [] }, pr: { before: [] } });
  const run = spawnSync(process.execPath, [script, at.project], { encoding: 'utf8', env: { ...process.env, ...at.env } });
  assert.equal(run.status, 0, run.stderr);
  assert.ok(run.stdout.includes('flow.points.gate.before: run oxlint on *.mts (user); run prettier --write (local); run knip (project)'), run.stdout);
  assert.ok(run.stdout.includes('flow.points.followUp.conflict: container pnpm install --lockfile-only (project); gate container pnpm test (project)'), run.stdout);
  assert.ok(run.stdout.includes('flow.points.merge.before: none'), run.stdout);
  for (const [files, message] of [
    [{ user: { flow: { points: { followUp: { conflict: { steps: [{ container: 'make' }], gate: { container: 'make test' } } } } } } }, /flow\.points\.followUp\.conflict\.steps\[0\]\.container: followUp\.conflict takes no container step from the user config/],
    [{ user: { flow: { points: { gate: { before: [{ run: ['a'] }, { run: ['b'] }, { run: ['c'] }, { run: ['d'] }, { run: ['e'] }, { run: ['f'] }] } } } } }, /flow\.points\.gate\.before: must be a list of at most 5 steps/],
    [{ user: { flow: { points: { gate: { before: [{ container: 'make' }] } } } } }, /flow\.points\.gate\.before\[0\]\.container: gate\.before takes no container step from the user config/],
    [{ user: { flow: { points: { merge: { before: [{ run: ['check'], atNever: 'skip' }] } } } } }, /flow\.points\.merge\.before\[0\]\.atNever: must be one of hold, merge/],
    [{ user: { flow: { points: { merge: { before: [{ run: ['check'], files: ['*.mts'] }] } } } } }, /flow\.points\.merge\.before\[0\]\.files: unknown key/],
    [{ project: { flow: { points: { merge: { before: [{ container: 'make' }] } } } } }, /flow\.points\.merge\.before\[0\]\.container: merge\.before takes no container step from the project config/],
    [{ project: { flow: { points: { followUp: { conflict: { steps: [{ container: 'make' }] } } } } } }, /flow\.points\.followUp\.conflict\.gate: must be a container step/],
    [{ project: { beforeGate: [{ run: ['oxlint'] }] } }, null],
  ] as [Files, RegExp][]) {
    if (message) assert.throws(() => resolveConfig(setup(files)), message, JSON.stringify(files));
    // A project config's unknown key is ignored, never run.
    else assert.deepEqual([resolveConfig(setup(files)).ignored, resolveConfig(setup(files)).flow.points.gate.before], [['beforeGate'], []]);
  }
});

void test('config: newer points: a project config ignores an unknown step or point; elsewhere they refuse the file', () => {
  for (const [points, ignored] of [
    [{ gate: { after: [{ run: ['echo'] }] } }, ['flow.points.gate.after']],
    [{ future: { before: [] } }, ['flow.points.future']],
    [{ future: true }, ['flow.points.future']],
  ]) {
    const config = resolveConfig(setup({ project: { flow: { points } } }));
    assert.deepEqual([config.ignored, config.flow.points.gate.before], [ignored, []], JSON.stringify(points));
  }
  for (const [files, message] of [
    [{ project: { flow: { points: { merge: { before: [{ ext: 'Acme' }] } } } } }, /flow\.points\.merge\.before\[0\]\.ext: must be an approved extension's check/],
    [{ user: { flow: { points: { gate: { after: [{ run: ['echo'] }] } } } } }, /flow\.points\.gate\.after: unknown key/],
    [{ user: { flow: { points: { future: true } } } }, /flow\.points\.future: unknown key/],
  ] as [Files, RegExp][]) assert.throws(() => resolveConfig(setup(files)), message, JSON.stringify(files));
});

void test('config: no project run at watcher points: a project run step at a point the watcher runs refuses the file', () => {
  for (const point of ['followUp.conflict', 'followUp.redCi', 'followUp.redCiFix', 'followUp.conflictFix', 'merge.before', 'ready.before']) {
    const [step = '', name = ''] = point.split('.');
    const value = point === 'followUp.conflict' ? { steps: [{ run: ['make'] }], gate: { container: 'make test' } } : [{ run: ['make'] }];
    const at = point === 'followUp.conflict' ? 'flow\\.points\\.followUp\\.conflict\\.steps\\[0\\]' : `flow\\.points\\.${step}\\.${name}\\[0\\]`;
    const files = { project: { flow: { points: { [step]: { [name]: value } } } } };
    assert.throws(() => resolveConfig(setup(files)), (e) => refusal(e).file === 'project' && new RegExp(`${at}\\.run: ${point.replace('.', '\\.')} takes no run step from the project config; a cloned repository must not choose a command the watcher runs on this machine`).test(refusal(e).message), point);
  }
  assert.throws(() => resolveConfig(setup({ project: { flow: { points: { ready: { before: [{ container: 'make check' }] } } } } })), /flow\.points\.ready\.before\[0\]\.container: ready\.before takes no container step from the project config/);
});

void test('config: app thresholds: a user config that sets one shows it with the defaults of the others, and a wrong value is refused', () => {
  const { project, env } = setup({ user: { app: { failedTaskHours: 48 } } });
  const shown = spawnSync(process.execPath, [script, project, '--json'], { env: { ...process.env, ...env }, encoding: 'utf8' });
  assert.equal(shown.status, 0, shown.stderr);
  assert.deepEqual(JSON.parse(shown.stdout).app, { stalePollMinutes: 10, failedTaskHours: 48, usageNearPoints: 5, stuckMinutes: 30 });
  for (const [files, message] of [
    ...[0, -1, 2.5, '10'].map((minutes) => [{ user: { app: { stalePollMinutes: minutes } } }, /app\.stalePollMinutes: must be a whole number of 1 or more/]),
    [{ user: { app: { usageNearPoints: 0 } } }, /app\.usageNearPoints: must be a whole number from 1 to 99/],
    [{ user: { app: { staleMinutes: 5 } } }, /app\.staleMinutes: unknown key/],
    [{ project: { app: { failedTaskHours: 48 } } }, /cedarloom\.json: app: user-only/],
  ] as [Files, RegExp][]) assert.throws(() => resolveConfig({ ...setup(files), repo: 'owner/repo' }), message);
});

void test('config: --hook emits the line CedarLoom: active across all agents and writes the session\'s shell lines once to CLAUDE_ENV_FILE on claude only', () => {
  const at = setup({ user: { features: { away: false } } });
  for (const agent of ['claude', 'codex', 'antigravity', 'opencode']) {
    const envFile = join(at.project, `${agent}.env`);
    // A session that resumes runs the hook again on the same file.
    for (let start = 0; start < 2; start += 1) {
      const run = spawnSync(process.execPath, [script, at.project, '--hook', '--agent', agent], {
        encoding: 'utf8',
        env: { ...process.env, ...at.env, PATH: '', CLAUDE_ENV_FILE: envFile },
      });
      assert.equal(run.status, 0, run.stderr);
      const out = JSON.parse(run.stdout);
      assert.equal(out.hookSpecificOutput.additionalContext, 'CedarLoom: active');
    }
    if (agent === 'claude') assert.equal(readFileSync(envFile, 'utf8'), 'export CEDARLOOM_ACTIVE=1\nif [ -n "${ZSH_VERSION:-}" ]; then setopt no_nomatch; fi\n');
    else assert.equal(existsSync(envFile), false);
  }
  // In each shell this machine has, a pattern without a match reaches the program as it is.
  // The home is the test's: zsh reads .zshenv of the machine's home, and macOS's bash .bashrc, as the input Node.js gives it is a socket.
  for (const shell of ['/bin/sh', '/bin/bash', '/bin/zsh'].filter((path) => existsSync(path))) {
    const seen = spawnSync(shell, ['-c', '. "$0" && printf %s --include=*.none', join(at.project, 'claude.env')], { cwd: at.project, encoding: 'utf8', env: at.env });
    assert.deepEqual([seen.stdout, seen.stderr, seen.status], ['--include=*.none', '', 0], shell);
  }
  // An unwritable CLAUDE_ENV_FILE warns via systemMessage instead of failing SessionStart.
  const badEnv = join(at.project, 'no-such-dir', 'claude.env');
  const warned = spawnSync(process.execPath, [script, at.project, '--hook', '--agent', 'claude'], {
    encoding: 'utf8',
    env: { ...process.env, ...at.env, PATH: '', CLAUDE_ENV_FILE: badEnv },
  });
  assert.equal(warned.status, 0, warned.stderr);
  const out = JSON.parse(warned.stdout);
  assert.match(out.systemMessage, /CLAUDE_ENV_FILE/);
  assert.equal(out.hookSpecificOutput.additionalContext, 'CedarLoom: active');
});

void test('config: --capabilities prints resolved capabilities as JSON without external agent lookups', () => {
  const version = JSON.parse(readFileSync(new URL('../../../plugins/cedarloom/.claude-plugin/plugin.json', import.meta.url), 'utf8')).version;
  const at = setup({ user: { providers: { issues: 'gitlab' }, features: { bench: true } } });
  const run = spawnSync(process.execPath, [script, at.project, '--capabilities'], {
    encoding: 'utf8',
    env: { ...process.env, ...at.env, PATH: '' },
  });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout), {
    active: true,
    version,
    features: { rules: true, guard: true, away: true, scores: true, judge: false, bench: true, kaizen: false, cswap: false, ponytail: false },
    providers: { repository: 'github', issues: 'gitlab' },
    skills: ['assistant', 'away', 'flow-build', 'flow-fix', 'flow-recheck', 'flow-review', 'flow-security-review', 'flows', 'setup', 'triggers', 'workflow'],
    githubHost: 'github.com',
  });
});

void test('config: project extensions only request', () => {
  const source = 'https://github.com/example/ext.git', commit = 'a'.repeat(40);
  const at = setup({ project: { extensions: ['cswap', { source, commit }] } });
  const stateHome = join(at.project, 'state');
  const resolved = resolveConfig({ ...at, env: { ...at.env, XDG_STATE_HOME: stateHome } });
  assert.deepEqual(resolved.extensions, ['cswap', { source, commit }]);
  // Requesting extensions never installs anything or creates the extension store.
  assert.equal(existsSync(join(stateHome, 'cedarloom', 'extensions')), false);

  // Invalid entries, duplicates, and user/local extensions are refused.
  for (const [extensions, message] of [
    [['con'], /extensions\[0\]: must be cswap, ponytail or \{ "source": "<git url>", "commit": "<full commit id>" \}/],
    // A plain URL is refused with the entry to write instead.
    [[source], /extensions\[0\]: .*write \{ "source": "https:\/\/github\.com\/example\/ext\.git", "commit": "<full commit id>" \}/],
    [[{ source: 'http://insecure.example/repo.git', commit }], /extensions\[0\]\.source: must be a git URL/],
    [[{ source, commit: 'a'.repeat(7) }], /extensions\[0\]\.commit: must be a full commit id/],
    [[{ source }], /extensions\[0\]\.commit: must be a full commit id/],
    [['cswap', 'cswap'], /extensions\[1\]: duplicate extension request cswap/],
    // Another commit and another spelling of the URL are the same source.
    [[{ source, commit }, { source: 'git@github.com:Example/ext', commit: 'b'.repeat(40) }], /extensions\[1\]: duplicate extension request git@github\.com:Example\/ext/],
  ] as [unknown[], RegExp][]) assert.throws(() => resolveConfig(setup({ project: { extensions } })), message);
  assert.throws(() => resolveConfig(setup({ user: { extensions: ['cswap'] } })), /extensions: unknown key/);
});

void test('config: bench.retainTrials user only: the user config sets it, a project config refuses it', () => {
  const resolved = (user: object) => resolveConfig(setup({ user })).bench.retainTrials;
  assert.equal(resolved({ bench: { retainTrials: 2 } }), 2);
  for (const [files, message] of [
    [{ project: { bench: { retainTrials: 2 } } }, /cedarloom\.json: bench: set it in the user or local config/],
    [{ user: { bench: { retainTrials: -1 } } }, /bench\.retainTrials: must be a whole number from 0 to 1000/],
  ] as [Files, RegExp][]) assert.throws(() => resolveConfig(setup(files)), message);
});

void test('waitsForMerge: cedarloom merge takes a labelled pull request only at the head the watcher judged, and only where nothing but the merge waits', () => {
  const line = 'not merged, labelled cl:needs-human: merge at medium risk asks you first at abc';
  assert.equal(waitsForMerge(line, 'abc'), true);
  assert.equal(waitsForMerge(line, 'def'), false);
  assert.equal(waitsForMerge('not merged, labelled cl:needs-human: sensitive paths a: merge at medium risk asks you first at abc', 'abc'), false);
  assert.equal(waitsForMerge(`${line}, at the host alone`, 'abc'), false);
});

void test('resolveProviders warns on a refused user config and applies the default providers, and a refused project config still throws', () => {
  const lines: string[] = [];
  mock.method(console, 'error', (line: string) => lines.push(line));
  try {
    const refused = { providers: { repository: 'gitlab' }, ownerAsk: true };
    assert.equal(resolveProviders(setup({ user: refused })).repository, 'github');
    assert.match(lines.join('\n'), /^warning: user config refused, the default providers apply: .*cedarloom\.json: ownerAsk: unknown key/);
    assert.throws(() => resolveProviders(setup({ project: { autonomy: { level: 'strict' } } })), /cedarloom\.json: autonomy/);
  } finally { mock.restoreAll(); }
});

void test('decisions target: defaults to off, accepts repo across layers, and refuses any other value', () => {
  const def = resolveConfig(setup());
  assert.deepEqual(def.decisions, { target: 'off' });
  assert.equal(def.sources['decisions.target'], 'default');

  const inUser = resolveConfig(setup({ user: { decisions: { target: 'repo' } } }));
  assert.deepEqual(inUser.decisions, { target: 'repo' });
  assert.equal(inUser.sources['decisions.target'], 'user');

  const inProject = resolveConfig(setup({ project: { decisions: { target: 'repo' } } }));
  assert.deepEqual(inProject.decisions, { target: 'repo' });
  assert.equal(inProject.sources['decisions.target'], 'project');

  const overridden = resolveConfig({
    ...setup({ user: { repos: { 'owner/repo': { decisions: { target: 'repo' } } } }, project: { decisions: { target: 'off' } } }),
    repo: 'owner/repo',
  });
  assert.deepEqual(overridden.decisions, { target: 'off' });
  assert.equal(overridden.sources['decisions.target'], 'project');

  for (const [files, message] of [
    [{ user: { decisions: { target: 'vault' } } }, /decisions\.target: must be one of off, repo/],
    [{ project: { decisions: { target: 'vault' } } }, /cedarloom\.json: decisions\.target: must be one of off, repo/],
    [{ user: { decisions: { target: 'wiki' } } }, /decisions\.target: must be one of off, repo/],
    [{ project: { decisions: { target: true } } }, /cedarloom\.json: decisions\.target: must be one of off, repo/],
    [{ user: { decisions: { target: 1 } } }, /decisions\.target: must be one of off, repo/],
    [{ user: { decisions: 'repo' } }, /decisions: must be an object/],
  ] as [Files, RegExp][]) assert.throws(() => resolveConfig(setup(files)), message);
});

test('accounts: a provider name without its extension is refused, naming the extension provider to set', () => {
  assert.throws(() => resolveConfig(setup({ user: { accounts: { claude: 'cswap' } } })), /accounts\.claude: .*cswap\/cswap/);
});
