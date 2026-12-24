import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { resolveConfig } from '@cedarloom/config/config';
import { labelRisk, looser, oldRiskLabel, skipsReview } from '@cedarloom/config/flow';
import { grade, MERGE_RISK } from '@cedarloom/config/grade';
import { appendEvent, readJournal, recordArtifact, reduceRun } from '@cedarloom/flow/journal';
import { prRisk } from '../src/merge/grade.mts';
import { sensitiveFiles } from '../src/merge/hold.mts';
import { emptyPool, planServer } from '../src/model-servers.mts';
import type { Pr } from '../src/records/pull-request.mts';
import { runStart } from '../src/runs/facts.mts';
import { reviewAfterOf } from '../src/starts/brief.mts';

// What each of the three classes gave before there were four, and the classes that must give at least that now: low and medium what
// routine gave, high what elevated gave. Every value is written out, so no change of a list or a comparison loosens a class unseen.
const GATE = { review: 1, fixRounds: 1, recheck: 'blocking', spec: false, securityReview: false };
const BEFORE = [
  {
    was: 'routine', now: ['low', 'medium'], gate: GATE, build: 'standard medium-high', skips: true, server: true, reviewAfter: false, merge: 'low', batch: true, userFixRounds: true,
    asks: { always: true, elevated: false, critical: false, never: false },
  },
  {
    was: 'elevated', now: ['high'], gate: GATE, build: 'standard medium-high', skips: false, server: false, reviewAfter: true, merge: 'medium', batch: true, userFixRounds: true,
    asks: { always: true, elevated: true, critical: false, never: false },
  },
  {
    was: 'critical', now: ['critical'], gate: { review: 1, fixRounds: 2, recheck: 'always', spec: true, securityReview: true }, build: 'frontier medium-high', skips: false, server: false, reviewAfter: true, merge: 'high', batch: false, userFixRounds: false,
    asks: { always: true, elevated: true, critical: true, never: false },
  },
] as const;
const LINES = `## ${MERGE_RISK}\n\n- Alignment: low - a\n- Impact: low - b\n- Verification: low - c\n- Door: two-way - d\n- Error detection: low - e\n`;

test('risk levels: each class keeps the gates, models, batch rules and owner stops of the class it replaces', () => {
  // The settings of o/r under a user config that sets only needsHuman, whose never stands at the top level alone.
  const settings = (needsHuman: string) => {
    const home = mkdtempSync(join(tmpdir(), 'risk-levels-'));
    mkdirSync(join(home, 'cedarloom'));
    writeFileSync(join(home, 'cedarloom', 'cedarloom.json'), JSON.stringify(needsHuman === 'never' ? { needsHuman } : { watch: { repos: { 'o/r': { needsHuman } } } }));
    return resolveConfig({ project: home, repo: 'o/r', env: { HOME: home, XDG_CONFIG_HOME: home } });
  };
  const at = { always: settings('always'), elevated: settings('elevated'), critical: settings('critical'), never: settings('never') };
  const { models, flow } = at.always;
  for (const { was, now, ...row } of BEFORE) for (const risk of now) {
    const build = models.levels.build[risk];
    const pools = { lab: emptyPool('lab-ext/vllm') };
    assert.deepEqual({
      gate: flow.gates[risk],
      build: `${build.grade} ${build.effort?.low}-${build.effort?.high}`,
      skips: skipsReview(risk, flow.gates[risk]),
      server: planServer({ risk, candidates: [{ agent: 'opencode', model: 'lab/m' }], servers: { lab: 'lab-ext/vllm' }, pools, busy: new Set() }).eligible,
      reviewAfter: reviewAfterOf(risk, { merge: true, flow }) !== null,
      merge: grade({ body: LINES, issues: [{ ref: 'o/r#1', risk }], critical: false, revert: null }).grade,
      batch: Object.hasOwn(flow.batch.flow, risk),
      userFixRounds: looser(risk, 'fixRounds', 3, 2) !== null,
      asks: Object.fromEntries(Object.entries(at).map(([level, { answers }]) => [level, answers.merge[risk] === 'ask'])),
    }, row, `${risk}, ${was} before`);
  }
});

test('risk levels: every built-in sensitive path still raises a run to critical', () => {
  // The list as it was with three classes, a file under each folder of it (sensitiveFiles gives the files that raise a run, step-ends.mts escalate).
  const files = [
    '.github/workflows/a.yml', '.github/actions/a/action.yml', '.github/agents/a.md', '.gitlab-ci.yml', '.gitlab/a.yml', '.gitea/workflows/a.yml', '.gitea/actions/a.yml', '.forgejo/workflows/a.yml', '.forgejo/actions/a.yml', 'azure-pipelines.yml', 'azure-pipelines.yaml', '.azuredevops/a.yml',
    'orca.yaml', '.github/hooks/a', '.github/copilot/a', '.github/mcp.json', '.github/lsp.json', '.github/extensions/a', '.github/skills/a', 'a/.claude/a', 'a/.copilot/a', 'a/.opencode/a', 'a/opencode.json', 'a/opencode.jsonc', 'a/.gemini/a', 'a/.agents/a', 'a/.mcp.json', 'a/.codex/a', 'a/.cursor/a', 'a/.vscode/a', 'a/.husky/a', 'a/.githooks/a', 'a/.pre-commit-config.yaml', 'a/.devcontainer/a', 'a/.devcontainer.json',
    '.github/rulesets/a.json', '.github/settings.yml', '.github/CODEOWNERS', '.gitlab/CODEOWNERS', '.gitea/CODEOWNERS', '.forgejo/CODEOWNERS', 'CODEOWNERS', 'docs/CODEOWNERS', 'cedarloom.json', 'a/.cedarloom/a',
    '.github/renovate.json', '.github/renovate.json5', '.github/renovate.jsonc', '.github/mergify.yml', '.github/mergify.yaml', '.github/.kodiak.toml', 'renovate.json', 'renovate.jsonc', 'renovate.json5', '.renovaterc', '.renovaterc.json', '.renovaterc.jsonc', '.renovaterc.json5', '.mergify.yml', '.mergify.yaml', '.mergify/a', '.kodiak.toml', '.release-please-manifest.json',
  ];
  assert.deepEqual(sensitiveFiles(files, [], []), files);
  assert.deepEqual(sensitiveFiles(['src/a.mts', 'docs/a.md'], [], []), []);
});

test('risk levels: a risk label by an old class name gives no class, and beside it a new one counts as high at least', () => {
  const risk = (...labels: string[]) => [labelRisk(labels, ['cl:risk']), oldRiskLabel(labels, ['cl:risk'])];
  assert.deepEqual([risk('cl:risk:elevated'), risk('cl:risk:elevated', 'cl:risk:low'), risk('CL:Risk:Routine', 'cl:risk:critical'), risk('cl:risk:low')], [[null, true], ['high', true], ['critical', true], ['low', false]]);
});

test('risk levels: a run started with three classes keeps its review gates and decision answers', () => {
  const start = join(mkdtempSync(join(tmpdir(), 'start-')), 'start.json');
  const gate = { review: 1, fixRounds: 1, recheck: 'blocking', spec: false, securityReview: false };
  writeFileSync(start, JSON.stringify({
    review: { gates: { routine: { ...gate, review: 0 }, elevated: gate, critical: { ...gate, spec: true } }, recheckShare: 0.25, sensitivePaths: [] },
    decisions: { target: 'repo', group: null, existing: null, ask: { routine: 'notify', elevated: 'ask', critical: 'ask' } },
  }));
  appendEvent('run-old-start', { event: 'run.started', repo: 'o/r', template: 'builtin/implement', risk: 'medium' });
  recordArtifact('run-old-start', { sourcePath: start, name: 'start.json', kind: 'run-start' });
  const read = runStart(reduceRun('run-old-start', readJournal('run-old-start').events));
  assert.deepEqual(read.review?.gates, { low: { ...gate, review: 0 }, medium: { ...gate, review: 0 }, high: gate, critical: { ...gate, spec: true } });
  assert.deepEqual(read.decisions?.ask, { low: 'notify', medium: 'notify', high: 'ask', critical: 'ask' });
});

test('risk levels: an old label on a pull request holds its class at high, above the class its build ran at', () => {
  const risk = (...names: string[]) => prRisk('o/r', { number: 5, headRefName: 'b', labels: names.map((name) => ({ name })) } as Pr, [], [{ risk: 'medium' }] as Parameters<typeof prRisk>[3]);
  assert.deepEqual([risk(), risk('cl:risk:elevated'), risk('cl:risk:critical', 'cl:risk:routine')], ['medium', 'high', 'critical']);
});
