import {
  ConfigCompare,
  extractCliVersion,
  LogQuery,
  Owner,
  ProjectStates,
  PullQuery,
  RepoName,
  WatchedRepos,
} from '@cedarloom/core';
import {
  inventory,
  capTask,
  holdIssue,
  cliCompatibility,
  cliUpdate,
  configCompare,
  entrySet,
  logLines,
  needsOwner,
  projectSettings,
  projectStates,
  pullList,
  pullView,
  changeRoots,
  rootOf,
  type WatchedClones,
  ownerSteps,
  questionAnswer,
  queueMove,
  runCliFix,
  setupChecks,
  startQueue,
  taskList,
  watcherCommand,
  watcherOverview,
  watcherState,
} from '@cedarloom/use-cases';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ERRORS } from './api.ts';
import { lastAnswer, type Remembered } from './last-answer.ts';
import { replies } from './replies.ts';
import { type Machine, watchLists } from './route-context.ts';
import { BODIES, read } from './route-schema.ts';
import { promoteRoutes, benchRoutes } from './bench-api.ts';
import { flowRoutes } from './flows-api.ts';
import { inClones, cloneRead, agentRoutes, featureRoutes, settingsRoutes } from './settings-api.ts';
import { triggerRoutes } from './triggers-api.ts';
import { extensionRoutes } from './extensions-api.ts';
import {
  choiceRoutes,
  usageRoutes,
  measureRoutes,
  modelRoutes,
  attentionRoutes,
  journalRoutes,
} from './reports-api.ts';
import { kaizenRoutes, proposalRoutes } from './kaizen-api.ts';

// Each watched repository with the real path of its clone where that is a working tree's top.
const shown = ({ repos, findings }: WatchedClones): WatchedRepos => ({
  repos: repos.map((entry) => ({
    repo: entry.repo,
    workMode: entry.workMode,
    clone: changeRoots([entry], rootOf)[0]?.root ?? null,
  })),
  findings,
});

// The most seconds old an answer may be that a request's Cache-Control: max-age takes; a header without it takes any.
const maxAgeOf = (header: string | undefined): number | undefined => {
  const seconds = /(?:^|,)\s*max-age=(\d+)\s*(?:,|$)/i.exec(header ?? '')?.[1];
  return seconds === undefined ? undefined : Number(seconds);
};

// GET /api/watcher, /api/watcher/logs, /api/watcher/list and /api/watcher/repos: the watcher's status, its last log lines,
// its workers and its repositories, each read on its own; the repositories wait for a fresh read when the last one is older
// than the request's Cache-Control: max-age. GET /api/needs-owner: the needs-owner pull requests of owners.
// POST /api/watcher/poll and /api/watcher/mode: the commands that change only the local watcher; a change of mode answers
// once the repositories are read anew. POST /api/watcher/cap: sets the usage caps of a task's jobs.
const shortcutRoutes = (
  app: FastifyInstance,
  { exec, now, version }: Machine,
  repos: Remembered<WatchedClones>,
  controls: { log: (error: unknown) => void; reset: ((log: (error: unknown) => void) => void)[] },
): void => {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const { answer, output, kept } = replies(version);
  const status = lastAnswer(() => watcherState(exec, 'status'), now);
  controls.reset.push(status.reset);
  routes.get('/api/watcher', read(BODIES.output), async (_req, reply) => kept(reply, await status()));
  for (const part of ['logs', 'list'] as const) {
    routes.get(`/api/watcher/${part}`, read(BODIES.output), async (_req, reply) =>
      answer(reply, await watcherState(exec, part)),
    );
  }
  routes.get('/api/watcher/repos', read(BODIES.repos), async ({ headers }, reply) => {
    const listed = await repos(maxAgeOf(headers['cache-control']));
    return kept(reply, {
      ...listed,
      answer: listed.answer.ok ? { ok: true, value: shown(listed.answer.value) } : listed.answer,
    });
  });
  // One owner or several, as ?owner=a&owner=b; at most 10, since gh's search query has a length limit.
  const owners = z.strictObject({ owner: z.union([Owner, z.array(Owner).min(1).max(10)]) });
  const pulls = { schema: { querystring: owners, response: { 200: BODIES.needsOwner, ...ERRORS } } };
  routes.get('/api/needs-owner', pulls, async ({ query: { owner } }, reply) =>
    answer(reply, await needsOwner(exec, typeof owner === 'string' ? [owner] : owner)),
  );
  routes.post('/api/watcher/poll', read(BODIES.output), async (_req, reply) =>
    output(reply, await watcherCommand(exec, ['poll'])),
  );
  const mode = { schema: { body: BODIES.mode, response: { 200: BODIES.output, ...ERRORS } } };
  routes.post('/api/watcher/mode', mode, async ({ body }, reply) => {
    const done = await watcherCommand(exec, ['mode', body.repo, body.workMode]);
    // The repositories in memory hold the mode before the change; the next GET answers with the new one.
    if (done.ok) await repos.renew(controls.log);
    return output(reply, done);
  });
  // A new cap lets a task's jobs spend more usage: only a checked task and value reach the command line.
  const cap = { schema: { body: BODIES.cap, response: { 200: BODIES.output, ...ERRORS } } };
  routes.post('/api/watcher/cap', cap, async ({ body }, reply) => output(reply, await capTask(exec, body)));
  // A hold keeps an issue from starting until it is lifted: only a checked issue reaches the command line.
  const hold = { schema: { body: BODIES.hold, response: { 200: BODIES.output, ...ERRORS } } };
  routes.post('/api/watcher/hold', hold, async ({ body }, reply) => output(reply, await holdIssue(exec, body)));
};

// GET /api/cli/compat: the installed command's version against the app's. POST /api/cli/update and /api/fix: the CLI's
// update, the only route that runs it, and its allowlisted fix actions; a successful update or watcher start/stop drops every
// kept answer, so the next read is fresh.
const cliRoutes = (
  app: FastifyInstance,
  { exec, version, restart }: Machine,
  controls: { log: (error: unknown) => void; reset: ((log: (error: unknown) => void) => void)[] },
): void => {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const { output, refuse } = replies(version);
  routes.get('/api/cli/compat', read(BODIES.cliCompat), async () => cliCompatibility(exec, version));
  const forgetAnswers = (): void => {
    for (const clear of controls.reset) clear(controls.log);
  };
  // An update that leaves the command at another version than the app restarts the app at that version, once the answer
  // that says so is sent.
  routes.post('/api/cli/update', read(BODIES.cliUpdated), async (_req, reply) => {
    const done = await cliUpdate(exec);
    if (!done.ok) return refuse(reply, done.refusal);
    forgetAnswers();
    const compat = await cliCompatibility(exec, version);
    const target = compat.status === 'mismatch' && compat.version !== null ? extractCliVersion(compat.version) : null;
    const planned = target === null ? null : await restart(target);
    if (planned?.handOver !== undefined) reply.raw.once('finish', planned.handOver);
    return { output: done.value, restart: planned?.answer ?? null };
  });
  // Only allowlisted, schema-checked cedarloom CLI fix actions reach the command line.
  const fix = { schema: { body: BODIES.fix, response: { 200: BODIES.output, ...ERRORS } } };
  routes.post('/api/fix', fix, async ({ body }, reply) => {
    const done = await runCliFix(exec, body);
    if (done.ok && (body.kind === 'watcher-start' || body.kind === 'watcher-stop')) {
      forgetAnswers();
    }
    return output(reply, done);
  });
};

// POST /api/answer: posts the owner's choice on the open question of a todo step with `cedarloom answer`. Only a checked
// owner/repo#n, letter and question id reach the command line. A posted answer closes the question and a refusal says the
// steps changed (a newer question, a reply already there), so `stale` drops the steps read before either.
const answerRoute = (app: FastifyInstance, { exec, version }: Machine, stale: () => void): void => {
  const { output } = replies(version);
  const schema = { body: BODIES.answer, response: { 200: BODIES.output, ...ERRORS } };
  app.withTypeProvider<ZodTypeProvider>().post('/api/answer', { schema }, async ({ body }, reply) => {
    const done = await questionAnswer(exec, body);
    stale();
    return output(reply, done);
  });
};

// GET /api/projects: GitHub's state of every watched repository, in one read kept like the overview's. GET /api/projects/settings:
// one repository's settings with their config layers. POST /api/projects/setting: sets or removes one of its own `watch` entry;
// its work mode stands in the watch list too, which `stale` drops.
const projectRoute = (
  app: FastifyInstance,
  { exec, execIn, now, version }: Machine,
  repos: Remembered<WatchedClones>,
  stale: () => void,
): Remembered<ProjectStates> => {
  // The watch list's warning that it could not list an owner's repositories stays with the answer.
  const projects = lastAnswer(async () => {
    const listed = (await repos()).answer;
    if (!listed.ok) return listed;
    const clones = new Map(changeRoots(listed.value.repos, rootOf).map(({ repo, root }) => [repo, execIn(root)]));
    const states = await projectStates(
      exec,
      listed.value.repos.map(({ repo }) => repo),
      clones,
    );
    if (!states.ok) return states;
    return { ok: true, value: { ...states.value, findings: [...listed.value.findings, ...states.value.findings] } };
  }, now);
  const { answer, kept } = replies(version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  routes.get('/api/projects', read(BODIES.projects), async (_req, reply) => kept(reply, await projects()));
  const one = { querystring: z.strictObject({ repo: RepoName }), response: { 200: BODIES.projectSettings, ...ERRORS } };
  routes.get('/api/projects/settings', { schema: one }, async ({ query }, reply) =>
    answer(reply, await projectSettings(exec, query.repo)),
  );
  const entry = { body: BODIES.entry, response: { 200: BODIES.saved, ...ERRORS } };
  routes.post('/api/projects/setting', { schema: entry }, async ({ body }, reply) => {
    const done = await entrySet(exec, body);
    if (done.ok && body.setting === 'workMode') stale();
    return answer(reply, done.ok ? { ok: true, value: { saved: true } } : done);
  });
  return projects;
};

// GET /api/config: each folder's comparison, of a picked clone or of the home folder, kept like the overview's, one per
// watched clone; answers the function that resets them all.
const configRoute = (
  app: FastifyInstance,
  machine: Machine,
  clones: ReturnType<typeof inClones>,
): ((log: (error: unknown) => void) => void) => {
  const { answer, kept } = replies(machine.version);
  const compares = new Map<string, Remembered<ConfigCompare>>();
  app.withTypeProvider<ZodTypeProvider>().get('/api/config', cloneRead(BODIES.config), async ({ query }, reply) => {
    const folder = await clones.folder(query.clone);
    if (!folder.ok) return answer(reply, folder);
    const { value: root } = folder;
    const exec = root === null ? machine.exec : machine.execIn(root);
    const compare = compares.get(root ?? '') ?? lastAnswer(() => configCompare(exec), machine.now);
    compares.set(root ?? '', compare);
    return kept(reply, await compare());
  });
  return (log) => {
    for (const compare of compares.values()) compare.reset(log);
  };
};

// GET /api/overview and GET /api/pulls, the owner's open pull requests, each kept, and GET /api/pulls/view, one of them; the resets of the kept.
const pullRoutes = (app: FastifyInstance, { exec, now, version }: Machine): Remembered<unknown>['reset'][] => {
  const { answer, kept } = replies(version);
  const overview = lastAnswer(() => watcherOverview(exec), now);
  const pulls = lastAnswer(() => pullList(exec), now);
  // Only a checked reference reaches the command line.
  const view = { schema: { querystring: PullQuery, response: { 200: BODIES.pull, ...ERRORS } } };
  app
    .withTypeProvider<ZodTypeProvider>()
    .get('/api/overview', read(BODIES.overview), async (_req, reply) => kept(reply, await overview()))
    .get('/api/pulls', read(BODIES.pulls), async (_req, reply) => kept(reply, await pulls()))
    .get('/api/pulls/view', view, async ({ query }, reply) => answer(reply, await pullView(exec, query.ref)));
  return [overview.reset, pulls.reset];
};

/**
 * The watcher routes and the bench routes:
 * GET /api/config, /api/agents, /api/thresholds, /api/inventory, /api/todo, /api/watcher (the watcher's status), /api/watcher/logs,
 * /api/watcher/list, /api/watcher/repos, /api/needs-owner, /api/overview, /api/pulls, /api/pulls/view, /api/projects, /api/queue, /api/setup, /api/tasks, /api/cost,
 * /api/metrics, /api/report, /api/scores, /api/score/estimate, /api/score/unscored, /api/improvements, /api/mishaps, /api/features, /api/usage, /api/watcher/runs, /api/resources, /api/resources/past and
 * /api/logs (the watcher's log lines of a window and least level), /api/choices, /api/needs-human-never, /api/bench/suites and
 * /api/bench/candidate: the reads of the cedarloom command and gh. GET /api/bench: the bench's recorded runs.
 * The config, todo, status, repos, overview, pulls, projects, setup, cost and report reads take seconds, most of them crawling GitHub: they answer at
 * once with their last answer and start a fresh read at most once a minute.
 * POST /api/watcher/poll, /api/watcher/mode, /api/projects/setting and /api/queue/move: the commands that change only the local
 * watcher and its queue. POST /api/bench/add: adds a task to a bench suite of a scope. POST /api/bench/plan and
 * /api/bench/run: plan and start a bench run of picked tasks and configurations. POST /api/score: grades the due
 * jobs of one or more tasks with the rubric judge. POST /api/features/switch: turns a feature on or off in a config scope. POST /api/answer:
 * posts the owner's choice on the open question of a todo step with `cedarloom answer`.
 */
export const watcherRoutes = (
  app: FastifyInstance,
  machine: Machine,
  repos: Remembered<WatchedClones>,
  log: (error: unknown) => void,
): void => {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const { exec } = machine;
  const { refuse, answer, kept } = replies(machine.version);
  const lists = watchLists(machine, repos);
  const clones = inClones(machine, lists);
  const resetCompares = configRoute(app, machine, clones);
  agentRoutes(app, machine, clones);
  triggerRoutes(app, machine, lists);
  extensionRoutes(app, machine);
  routes.get('/api/inventory', read(BODIES.inventory), async (_req, reply) => answer(reply, await inventory(exec)));
  const todo = lastAnswer(() => ownerSteps(exec), machine.now);
  routes.get('/api/todo', read(BODIES.steps), async (_req, reply) => kept(reply, await todo()));
  answerRoute(app, machine, () => todo.reset(log));
  const staleRepos = (): void => repos.reset(log);
  const resetPulls = pullRoutes(app, machine);
  const projects = projectRoute(app, machine, repos, staleRepos);
  routes.get('/api/queue', read(BODIES.queue), async (_req, reply) => answer(reply, await startQueue(exec)));
  const setup = lastAnswer(() => setupChecks(exec), machine.now);
  routes.get('/api/setup', read(BODIES.setup), async (_req, reply) => kept(reply, await setup()));
  routes.get('/api/tasks', read(BODIES.tasks), async (_req, reply) => answer(reply, await taskList(exec)));
  // Only a window and a level of the fixed lists reach the command line.
  const logs = { schema: { querystring: LogQuery, response: { 200: BODIES.logs, ...ERRORS } } };
  routes.get('/api/logs', logs, async ({ query }, reply) => answer(reply, await logLines(exec, query)));
  const reset = [resetCompares, todo.reset, ...resetPulls, projects.reset, setup.reset, repos.reset];
  shortcutRoutes(app, machine, repos, { log, reset });
  cliRoutes(app, machine, { log, reset });
  measureRoutes(app, machine, reset);
  kaizenRoutes(app, machine);
  proposalRoutes(app, machine);
  attentionRoutes(app, machine);
  modelRoutes(app, machine);
  journalRoutes(app, machine);
  flowRoutes(app, machine, lists);
  benchRoutes(app, machine, lists);
  promoteRoutes(app, machine, lists);
  featureRoutes(app, machine, clones);
  settingsRoutes(app, machine, { clones, listed: lists.read, stale: staleRepos });
  usageRoutes(app, machine);
  choiceRoutes(app, machine);
  // The queue after the move: its unreached entries show it at once, its start order after the watcher's next poll.
  const move = { schema: { body: BODIES.move, response: { 200: BODIES.queue, ...ERRORS } } };
  routes.post('/api/queue/move', move, async ({ body }, reply) => {
    const moved = await queueMove(exec, body);
    return moved.ok ? answer(reply, await startQueue(exec)) : refuse(reply, moved.refusal);
  });
};
