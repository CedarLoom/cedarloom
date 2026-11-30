import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BotsPlan } from '@cedarloom/core';
import { expect, it } from 'vitest';
import { botsPlan } from './bots-plan.ts';
import type { Exec } from './process-output.ts';
import { fresh, project } from './test-fixtures.ts';

const COMMIT = '0123456789abcdef0123456789abcdef01234567';
const POLICY = '{ "schemaVersion": 3, "startLabel": "cl:ready-for-agent" }\n';
// models.mjs --json output, cut to the tasks the bots use.
const MODELS = {
  standard:
    '{"depth":"standard","risk":"low","tasks":{"coordinate":{"model":"opus","effort":"medium","row":"tasks.coordinate","file":"default"},"plan":{"model":"opus","effort":"high","row":"tasks.plan","file":"default"},"review":{"model":"opus","effort":"medium","row":"tasks.review","file":"default"},"implement":{"model":"opus","effort":"medium","row":"tasks.implement","file":"default"}}}',
  deep: '{"depth":"deep","risk":"low","tasks":{"coordinate":{"model":"opus","effort":"medium","row":"tasks.coordinate","file":"default"},"plan":{"model":"opus","effort":"high","row":"tasks.plan","file":"default"},"review":{"model":"opus","effort":"high","row":"depth.deep.review","file":"default"},"implement":{"model":"opus","effort":"high","row":"depth.deep.implement","file":"default"}}}',
};

// A project whose origin is acme/demo, with cedarloom.json on origin/HEAD, and a cl-workflow plugin folder.
const setup = () => {
  const { root } = project();
  mkdirSync(join(root, '.git'));
  const plugin = fresh();
  mkdirSync(join(plugin, 'generator'));
  writeFileSync(join(plugin, 'generator', 'generate.mjs'), '');
  mkdirSync(join(plugin, 'definitions'));
  const resolver = join(plugin, 'skills', 'workflow', 'models.mjs');
  const outputs = new Map([
    ['git remote get-url origin', 'git@github.com:acme/demo.git\n'],
    ['git rev-parse --verify --quiet origin/HEAD^{commit}', `${COMMIT}\n`],
    [`git ls-tree --name-only ${COMMIT} -- cedarloom.json`, 'cedarloom.json\n'],
    [`git show ${COMMIT}:cedarloom.json`, POLICY],
    [`node ${resolver} --repository - --depth standard --json < ${POLICY}`, MODELS.standard],
    [`node ${resolver} --repository - --depth deep --json < ${POLICY}`, MODELS.deep],
  ]);
  const exec: Exec = (program, args, { input }) => {
    const stdout = outputs.get([program, ...args].join(' ') + (input === undefined ? '' : ` < ${input}`));
    return stdout === undefined ? { status: 1, stdout: '', stderr: 'unrecorded' } : { status: 0, stdout, stderr: '' };
  };
  return { cwd: root, exec, pluginRoot: plugin, node: 'node', env: {} };
};

it('plans the five bots with their models, none present without ~/.orca', () => {
  const answer = botsPlan({ ...setup(), home: fresh() });

  expect(answer.refusals).toEqual([]);
  expect(BotsPlan.parse(answer.result)).toEqual({
    project: 'demo',
    commit: COMMIT,
    policyFile: true,
    bots: [
      { name: 'cl-demo', role: 'project', model: 'opus', effort: 'medium', present: false },
      { name: 'cl-builder', role: 'builder', model: 'opus', effort: 'medium', present: false },
      { name: 'cl-reviewer', role: 'reviewer', model: 'opus', effort: 'medium', present: false },
      { name: 'cl-planner', role: 'planner', model: 'opus', effort: 'high', present: false },
      { name: 'cl-maintain', role: 'maintain', model: 'opus', effort: 'high', present: false },
    ],
  });
});

it('marks a bot present where Orca has its folder', () => {
  const home = fresh();
  mkdirSync(join(home, '.orca', 'bots', 'cl-reviewer'), { recursive: true });
  writeFileSync(join(home, '.orca', 'bots', 'cl-reviewer', 'bot.json'), '{"name":"cl-reviewer"}');

  const answer = botsPlan({ ...setup(), home });

  expect(answer.result?.bots.map(({ name, present }) => [name, present])).toEqual([
    ['cl-demo', false],
    ['cl-builder', false],
    ['cl-reviewer', true],
    ['cl-planner', false],
    ['cl-maintain', false],
  ]);
});
