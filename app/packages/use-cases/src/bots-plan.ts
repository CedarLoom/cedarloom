import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { BotsPlan } from '@cedarloom/core';
import { z } from 'zod';
import { locatePlugin } from './plugin-locator.ts';
import { type ClaudeDirInputs, pluginsRoot } from './plugins-root.ts';
import { type Exec, type Output, type Runner, runnerOf } from './process-output.ts';
import { projectRoot } from './project-root.ts';
import { type Answer, stopped, stoppedOn } from './workflows.ts';

export interface BotsPlanRequest extends ClaudeDirInputs {
  exec: Exec;
  /** The --plugin-root folder, relative to cwd or absolute, or null to locate the installed plugin. */
  pluginRoot: string | null;
  /** The node executable that runs the plugin's model map resolver. */
  node: string;
}

type Role = BotsPlan['bots'][number]['role'];
// Each bot's model map task and depth, in the order setup plans them.
type Depth = 'standard' | 'deep';
const BOTS: readonly { role: Role; task: Task; depth: Depth }[] = [
  { role: 'project', task: 'coordinate', depth: 'standard' },
  { role: 'builder', task: 'implement', depth: 'standard' },
  { role: 'reviewer', task: 'review', depth: 'standard' },
  { role: 'planner', task: 'plan', depth: 'standard' },
  { role: 'maintain', task: 'implement', depth: 'deep' },
];

const Pair = z.object({ model: z.string(), effort: z.string() });
const ModelMap = z.object({ tasks: z.object({ coordinate: Pair, implement: Pair, review: Pair, plan: Pair }) });
type Task = keyof z.infer<typeof ModelMap>['tasks'];

interface Policy {
  project: string;
  commit: string;
  /** The text of cedarloom.json at commit, or null without one. */
  text: string | null;
}

// The project's name, as its origin names its repository, and cedarloom.json on the fetched default branch.
const policyOf = (git: (args: readonly string[]) => Output<string>): Output<Policy> => {
  const origin = git(['remote', 'get-url', 'origin']);
  if ('refusal' in origin) return origin;
  const project = /([^/:]+?)(?:\.git)?$/.exec(origin.value.trim())?.[1];
  if (project === undefined) return { refusal: { code: 'process.output-invalid', params: { command: 'git remote' } } };
  const head = git(['rev-parse', '--verify', '--quiet', 'origin/HEAD^{commit}']);
  if ('refusal' in head) return { refusal: { code: 'project.no-default-branch', params: {} } };
  const commit = head.value.trim();
  const listed = git(['ls-tree', '--name-only', commit, '--', 'cedarloom.json']);
  if ('refusal' in listed) return listed;
  if (listed.value.trim() !== 'cedarloom.json') return { value: { project, commit, text: null } };
  const shown = git(['show', `${commit}:cedarloom.json`]);
  return 'refusal' in shown ? shown : { value: { project, commit, text: shown.value } };
};

// Each bot with its task's model and effort from the resolver, run at each depth over the policy's text.
const botsOf = (
  run: Runner,
  request: BotsPlanRequest,
  { resolver, project, text }: { resolver: string; project: string; text: string },
): Output<BotsPlan['bots']> => {
  const tasksAt = (depth: Depth) =>
    run.json(request.node, [resolver, '--repository', '-', '--depth', depth, '--json'], ModelMap, text);
  const standard = tasksAt('standard');
  if ('refusal' in standard) return standard;
  const deep = tasksAt('deep');
  if ('refusal' in deep) return deep;
  const maps = { standard: standard.value.tasks, deep: deep.value.tasks };
  const bots = BOTS.map(({ role, task, depth }) => {
    const name = role === 'project' ? `cl-${project}` : `cl-${role}`;
    const { model, effort } = maps[depth][task];
    // Orca keeps each bot in a folder named after it.
    const present = existsSync(join(request.home, '.orca', 'bots', name, 'bot.json'));
    return { name, role, model, effort, present };
  });
  return { value: bots };
};

/**
 * The bots that the project's cedarloom.json on the fetched default branch plans, with the model map of the plugin's
 * resolver over the defaults, the user file and that file; present where Orca has the bot's folder.
 */
export const botsPlan = (request: BotsPlanRequest): Answer<BotsPlan> => {
  const root = projectRoot(request.cwd);
  if (typeof root !== 'string') return stopped([root]);
  const run = runnerOf(request.exec, root);
  const policy = policyOf((args) => run.text('git', args));
  if ('refusal' in policy) return stopped([policy.refusal]);
  const { project, commit, text } = policy.value;
  if (text === null) return { result: { project, commit, policyFile: false, bots: [] }, findings: [], refusals: [] };
  const override = request.pluginRoot === null ? null : resolve(request.cwd, request.pluginRoot);
  const located = locatePlugin({ pluginsRoot: pluginsRoot(request), cwd: request.cwd, project: root, override });
  if (located.plugin === null) return stoppedOn(located.findings);
  const resolver = join(located.plugin.root, 'skills', 'workflow', 'models.mjs');
  const bots = botsOf(run, request, { resolver, project, text });
  if ('refusal' in bots) return stopped([bots.refusal], located.findings);
  return { result: { project, commit, policyFile: true, bots: bots.value }, findings: located.findings, refusals: [] };
};
