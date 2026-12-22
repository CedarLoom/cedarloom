// The subcommand model: the owner's model override of a task (overrides.mts).
import { chmodSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { gradeModels, storedSources } from '@cedarloom/config/model-override';
import { sameRepo } from '@cedarloom/shared/repository';
import { cloneOf, DIR, edited, mappedOf, message, repoConfig, trackerOf, writeJson } from '../common.mts';
import { expired, OVERRIDES, readOverrides, type Stored, storedOf } from '../overrides.mts';
import { entryOf } from '../queue.mts';
import { flowOverrideSteps, pickAt } from '../runs/plan.mts';
import { resolveClass, taskRisk } from '../select/issue-reads.mts';
import { MODEL_USAGE } from './usage.mts';

// The texts a choice list offers: each grade, effort and vendor (an agent of agents), for the whole task and for each of steps.
const choicesOf = (steps: readonly string[], agents: readonly string[]) => ['', ...steps.map((s) => `${s}:`)].flatMap((scope) => [...['fast', 'standard', 'frontier'].map((g) => `model:${scope}${g}`), ...['medium', 'high', 'xhigh', 'max'].map((e) => `effort:${scope}${e}`), ...agents.map((a) => `vendor:${scope}${a}`)]);
// A task's risk class, from its issue's Risk line and risk labels (taskRisk), and its repository's config on its default branch.
function classOf(task: string, entry: NonNullable<ReturnType<typeof entryOf>>) {
  const mapped = mappedOf(entry.tracker);
  if (entry.key && !mapped) throw new Error(`${entry.tracker} is not in providers.issueMap: map it to a watched repository first`);
  const repo = mapped?.repo ?? entry.tracker;
  const issue = trackerOf(entry.tracker).issue(entry.tracker, entry.n);
  if (!issue) throw new Error(`${task} is no issue`);
  const read = repoConfig(repo);
  if (!read) throw new Error(`${repo}: its default branch was not read`);
  const { cfg } = read;
  const risk = taskRisk(entry.tracker, sameRepo(entry.tracker, repo), entry.n, issue.body, issue.labels, {});
  // The step roles its flow takes an override on: the plan of the template its labels and risk pick.
  try { return { cfg, risk, steps: flowOverrideSteps(cfg.flow, { risk, repo, paths: [], labels: issue.labels }, pickAt(cloneOf(repo, undefined), read.base, repo)) }; } catch (e) { throw new Error(`${task}: its flow was not read: ${message(e)}`); }
}
// `model list | choices <task> | set <task> <cli|app> <text>... | clear <task>`: the cedarloom command's read or edit of overrides.json
// (overrides.mts), an edit under its lock. set replaces the task's override with texts (model:<value>, effort:<value>, as a label's
// value after its prefix), by the CLI or the app, refused where one does not parse, names a step its flow lacks, or the issue's class
// refuses it now (its Risk line, under its repository's config on its default branch): a floor, a vendor not among the agents, or a
// model that vendor does not serve. choices returns the class, the steps of its flow and each of choicesOf the class allows alone.
// With --expect <time|none> an edit is refused where the task's override is not the one set at that time (none: no override): the
// caller built it from an override another session has changed since. Returns the overrides after it, and the grades of each
// task's repository, which name a grade's models (gradesOf).
export function modelCommand(args: string[]) {
  const usage = new Error(`usage: cedarloom.mts ${MODEL_USAGE}; --until is a future time`);
  let parsed;
  try { parsed = parseArgs({ args, allowPositionals: true, options: { expect: { type: 'string' }, until: { type: 'string' } } }); } catch { throw usage; }
  const { positionals: rest, values: { expect, until } } = parsed;
  if ((expect !== undefined && !rest.length) || (until !== undefined && (args[0] !== 'set' || !/^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:\d{2})?)?$/.test(until) || !(Date.parse(until) > Date.now())))) throw usage;
  const [verb = '', task = '', ...more] = rest;
  if (verb === 'list' && rest.length === 1) return withGrades(Object.fromEntries(Object.entries(readOverrides()).filter(([, o]) => !expired(o, Date.now()))));
  const entry = entryOf(task);
  const [from = '', ...texts] = more;
  if (!entry || (expect !== undefined && verb !== 'set' && verb !== 'clear') || !(verb === 'clear' || verb === 'choices' ? rest.length === 2 : verb === 'set' && (from === 'cli' || from === 'app') && texts.length > 0)) throw new Error(`usage: cedarloom.mts ${MODEL_USAGE}`);
  if (verb === 'choices') {
    const { cfg, risk, steps } = classOf(task, entry);
    const all = choicesOf(steps, cfg.agents);
    const allowed = (texts: string[]) => { const s = storedSources(texts); return !('problems' in s) && !resolveClass(s, cfg, risk, steps).ignored; };
    // A vendor is offered where it passes alone or with a grade of its scope, and an effort where it passes with a vendor of its scope, as the app sets them together.
    const scopeOf = (t: string) => t.split(':').slice(1, -1).join(':');
    const withOne = (t: string, kind: string) => all.some((m) => m.startsWith(kind) && scopeOf(m) === scopeOf(t) && allowed([t, m]));
    const choices = all.filter((t) => allowed([t]) || (t.startsWith('vendor:') && withOne(t, 'model:')) || (t.startsWith('effort:') && withOne(t, 'vendor:')));
    // Where an effort is valid: alone, and with which agent of its scope, so a picker offers only what the pick so far allows.
    const efforts = Object.fromEntries(choices.filter((t) => t.startsWith('effort:')).map((t) => [t, { alone: allowed([t]), vendors: cfg.agents.filter((a) => allowed([t, `vendor:${scopeOf(t) ? `${scopeOf(t)}:` : ''}${a}`])) }]));
    return { risk, steps, grades: gradeModels(cfg), choices, efforts };
  }
  if (verb === 'set') {
    const sources = storedSources(texts);
    if ('problems' in sources) throw new Error(`${task}: ${sources.problems.map((p) => `${p.what}: ${p.why}`).join('; ')}`);
    const { cfg, risk, steps } = classOf(task, entry);
    const lacking = [...new Set(sources.flatMap((s) => Object.keys(s.asked)))].filter((scope) => scope !== 'task' && !(steps as string[]).includes(scope));
    if (lacking.length) throw new Error(`${task}: its flow has no ${lacking.join(' or ')} step to set (${steps.join(', ')})`);
    const { ignored = [] } = resolveClass(sources, cfg, risk, steps);
    if (ignored.length) throw new Error(`${task} (${risk}): ${ignored.map((i) => `${i.what}: ${i.why}`).join('; ')}`);
  }
  // Private repository names: the state folder is its owner's only, as the watcher's start makes it.
  mkdirSync(DIR, { recursive: true, mode: 0o700 });
  chmodSync(join(DIR, '..'), 0o700);
  return edited(OVERRIDES, () => {
    const stored = Object.fromEntries(Object.entries(readOverrides()).filter(([, o]) => !expired(o, Date.now())));
    const was = storedOf(stored, task)?.at ?? 'none';
    if (expect !== undefined && expect !== was) throw new Error(`${task}: its override changed since you read it (${was === 'none' ? 'now none' : `now set at ${was}`}, not ${expect}): read it again`);
    const file = Object.fromEntries(Object.entries(stored).filter(([k]) => k.toLowerCase() !== task.toLowerCase()));
    const next = verb === 'set' ? { ...file, [task]: { from: from as 'cli' | 'app', at: new Date().toISOString(), ...(until === undefined ? {} : { until: new Date(until).toISOString() }), texts } } : file;
    const named = withGrades(next);
    writeJson(OVERRIDES, next);
    return named;
  });
}
// The overrides with the grades of each task's repository (its config on its default branch): none for a task whose config is not read.
function withGrades(overrides: Record<string, Stored>) {
  const grades: Record<string, ReturnType<typeof gradeModels>> = {};
  for (const task of Object.keys(overrides)) {
    const entry = entryOf(task);
    if (!entry) continue;
    const cfg = repoConfig(mappedOf(entry.tracker)?.repo ?? entry.tracker)?.cfg;
    if (cfg) grades[task] = gradeModels(cfg);
  }
  return { overrides, grades };
}
