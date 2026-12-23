import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { agent } from '../src/agent/contract.mts';
import { shortAnswerSteps } from '../src/short-answers.mts';

// The steps for every agent with these texts as Claude Code's settings.json, the project's settings.local.json and Codex's config.toml.
function steps({ claude, local, codex }: { claude?: string; local?: string; codex?: string }) {
  const home = mkdtempSync(join(tmpdir(), 'short-answers-'));
  if (claude !== undefined) writeFileSync(join(home, 'settings.json'), claude);
  if (codex !== undefined) writeFileSync(join(home, 'config.toml'), codex);
  const project = mkdtempSync(join(tmpdir(), 'short-answers-project-'));
  mkdirSync(join(project, '.claude'));
  if (local !== undefined) writeFileSync(join(project, '.claude', 'settings.local.json'), local);
  return (['claude', 'codex', 'antigravity', 'opencode'] as const).flatMap((a) => shortAnswerSteps(a, project, { CLAUDE_CONFIG_DIR: home, CODEX_HOME: home }))
    .map((s) => s.replaceAll(`${home}/`, '').replaceAll(`${project}/`, ''));
}
const CLAUDE = 'short answers (Claude Code): set outputStyle to "Concise" at the top level of settings.json';
const CODEX = 'short answers (Codex): set model_verbosity to "low" at the top level of config.toml';
const REPLACE = 'short answers (Claude Code): replace "cedarloom:CedarLoom", which no longer exists, with "Concise" as outputStyle in';

test('short answers: setup names each agent\'s setting where the user set none', () => {
  assert.deepEqual(steps({}), [CLAUDE, CODEX]);
  assert.deepEqual(steps({ claude: '{"model":"opus"}', codex: '# model_verbosity = "high"\nmodel = "gpt-6"\n' }), [CLAUDE, CODEX]);
});

test('short answers: setup names replacing the style that no longer exists', () => {
  assert.deepEqual(steps({ claude: '{"outputStyle":"cedarloom:CedarLoom"}', codex: 'model_verbosity = "low"\n' }), [`${REPLACE} settings.json`]);
  // /output-style saves its pick in the project, over the user's.
  assert.deepEqual(steps({ claude: '{"outputStyle":"Concise"}', local: '{"outputStyle":"cedarloom:CedarLoom"}', codex: 'model_verbosity = "low"\n' }), [`${REPLACE} .claude/settings.local.json`]);
});

test('short answers: setup leaves the user\'s own values, and names a file it cannot read without quoting it', () => {
  assert.deepEqual(steps({ claude: '{"outputStyle":"Explanatory"}', codex: 'model = "gpt-6"\nmodel_verbosity = \'high\'\n' }), []);
  // The project's file cannot be read; the user's own still gets its step.
  assert.deepEqual(steps({ claude: '{"outputStyle":"cedarloom:CedarLoom"}', local: '{"env":{"TOKEN": secret}}', codex: 'model_verbosity = "high"' }), [
    'short answers (Claude Code): .claude/settings.local.json cannot be read, so check its outputStyle yourself',
    `${REPLACE} settings.json`,
  ]);
});

test('short answers: a Codex worker starts with low verbosity unless the user set their own', () => {
  const before = process.env['CODEX_HOME'];
  const home = mkdtempSync(join(tmpdir(), 'short-answers-codex-'));
  process.env['CODEX_HOME'] = home;
  try {
    assert.ok(agent('codex').flags({ agent: 'codex' }).includes('model_verbosity="low"'));
    for (const own of ['model_verbosity = "high"\n', '"model_verbosity" = "high"\n']) {
      writeFileSync(join(home, 'config.toml'), own);
      assert.ok(!agent('codex').flags({ agent: 'codex' }).some((f) => f.startsWith('model_verbosity')), own);
    }
  } finally {
    if (before === undefined) delete process.env['CODEX_HOME'];
    else process.env['CODEX_HOME'] = before;
  }
});
