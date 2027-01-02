import { statSync } from 'node:fs';
import {
  type CliCompat,
  extractCliVersion,
  LogQuery,
  type OwnerSteps,
  ProjectStates,
  PullQuery,
  RepoName,
  type SetupChecks,
  TaskQuery,
  TaskWindow,
  WatchedRepos,
  TicketQuery,
} from '@cedarloom/core';
import {
  inventory,
  capTask,
  holdIssue,
  ticketList,
  ticketView,
  ticketIdea,
  ticketReady,
  ticketUnready,
  stopJob,
  tellJob,
  takeTask,
  handBackTask,
  retryTask,
  cliCompatibility,
  cliUpdate,
  configMigrate,
  configMigration,
  machineInstall,
  machineSetup,
  configCompare,
  entrySet,
  logLines,
  projectSettings,
  projectStates,
  pullList,
  pullView,
  changeRoots,
  rootOf,
  type WatchedClones,
  ownerSteps,
  queueAdd,
  queueMove,
  queueRemove,
  runCliFix,
  setupChecks,
  startQueue,
  storeVersion,
  taskList,
  taskNames,
  taskOpened,
  taskTokens,
  pollNow,
  setMode,
  watcherOverview,
} from '@cedarloom/use-cases';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ERRORS } from './api.ts';
import { lastAnswer, type Remembered } from './last-answer.ts';
import { replies } from './replies.ts';
import { type Machine, watchLists } from './route-context.ts';
import { BODIES, read } from './route-schema.ts';
import { benchAddRoutes, benchRoutes, benchRunRoutes } from './bench-api.ts';
import { heldAnswerRoutes } from './held-answers.ts';
import { flowRoutes } from './flows-api.ts';
import { branchRulesRoutes } from './branch-rules-api.ts';
import { projectChangeRoutes } from './projects-api.ts';
import { guardRulesRoutes } from './guard-rules-api.ts';
import { ruleTextRoutes } from './rule-texts-api.ts';
import { deliveryRoutes } from './deliveries-api.ts';
import { inClones, agentRoutes, featureRoutes, settingsRoutes, sharedFileRoute } from './settings-api.ts';
import { triggerRoutes } from './triggers-api.ts';
import { extensionRoutes } from './extensions-api.ts';
import {
  choiceRoutes,
  usageRoutes,
  accountsRoute,
  measureRoutes,
  modelRoutes,
  attentionRoutes,
  journalRoutes,
} from './reports-api.ts';
import { checkRoutes, kaizenRoutes, kaizenRunRoutes, proposalRoutes } from './kaizen-api.ts';

// Each watched repository with the real path of its clone where that is a working tree's top.
const shown = ({ repos, owners, pages, findings }: WatchedClones): WatchedRepos => ({
  owners,
  pages,
  repos: repos.map((entry) => ({
    repo: entry.repo,
    workMode: entry.workMode,
    modeFrom: entry.modeFrom,
    wouldStart: entry.wouldStart,
    clone: changeRoots([entry], rootOf)[0]?.root ?? null,
    ...(entry.problem === undefined ? {} : { problem: entry.problem }),
  })),
  findings,
});

// POST /api/watcher/stop: ends one job of a task; /api/watcher/tell ends it too, and the watcher continues it with the note.
// `ended` then drops the answers that show it at work. POST /api/watcher/take stops a task's worker for the user and /api/watcher/handback
// gives the task back. POST /api/watcher/retry: has the watcher go on with a failed ticket or a
// stopped pull request, whose old state `ended` drops too.
const taskWorkRoutes = (app: FastifyInstance, { exec, version }: Machine, ended: () => void): void => {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const { answer, output } = replies(version);
  // A stopped step is lost: only a checked task and job id reach the command line, and the command ends that job or none.
  const stop = { schema: { body: BODIES.stop, response: { 200: BODIES.output, ...ERRORS } } };
  routes.post('/api/watcher/stop', stop, async ({ body }, reply) => {
    const done = await stopJob(exec, body);
    // A refusal says the page was behind too.
    ended();
    return output(reply, done);
  });
  const tell = { schema: { body: BODIES.tell, response: { 200: BODIES.output, ...ERRORS } } };
  routes.post('/api/watcher/tell', tell, async ({ body }, reply) => {
    const done = await tellJob(exec, body);
    ended();
    return output(reply, done);
  });
  const take = { schema: { body: BODIES.take, response: { 200: BODIES.taken, ...ERRORS } } };
  routes.post('/api/watcher/take', take, async ({ body }, reply) => {
    // A stop that failed leaves the task taken too.
    const done = await takeTask(exec, body).finally(ended);
    return answer(reply, done);
  });
  // A push or a discard changes the work: only a checked task, choice, stage and summary reach the command line.
  const handback = { schema: { body: BODIES.handback, response: { 200: BODIES.output, ...ERRORS } } };
  routes.post('/api/watcher/handback', handback, async ({ body }, reply) => {
    const done = await handBackTask(exec, body).finally(ended);
    return output(reply, done);
  });
  const retry = { schema: { body: BODIES.retry, response: { 200: BODIES.output, ...ERRORS } } };
  routes.post('/api/watcher/retry', retry, async ({ body }, reply) => {
    const done = await retryTask(exec, body);
    ended();
    return output(reply, done);
  });
};

// GET /api/watcher/repos: the watcher's repositories and owners.
// POST /api/watcher/poll and /api/watcher/mode: the commands that change only the local watcher; a change of mode answers
// once the repositories are read anew. POST /api/watcher/cap: sets the usage caps of a task's jobs.
const controlRoutes = (
  app: FastifyInstance,
  machine: Machine,
  {
    repos,
    projects,
    ended,
  }: { repos: Remembered<WatchedClones>; projects: Remembered<ProjectStates>; ended: () => void },
  log: (error: unknown) => void,
): void => {
  const { exec, version } = machine;
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const { answer, output, kept } = replies(version);
  routes.get('/api/watcher/repos', read(BODIES.repos), async (_req, reply) => {
    const listed = await repos();
    return kept(reply, {
      ...listed,
      answer: listed.answer.ok ? { ok: true, value: shown(listed.answer.value) } : listed.answer,
    });
  });
  routes.post('/api/watcher/poll', read(BODIES.output), async (_req, reply) => output(reply, await pollNow(exec)));
  const mode = { schema: { body: BODIES.mode, response: { 200: BODIES.modeChanged, ...ERRORS } } };
  routes.post('/api/watcher/mode', mode, async ({ body }, reply) => {
    const done = await setMode(exec, body);
    // The repositories in memory hold the modes before the change; the next GET answers with the new ones. A refusal
    // may have followed a write of an own mode.
    await repos.renew(log);
    projects.reset(log);
    return answer(reply, done);
  });
  // A new cap lets a task's jobs spend more usage: only a checked task and value reach the command line.
  const cap = { schema: { body: BODIES.cap, response: { 200: BODIES.output, ...ERRORS } } };
  routes.post('/api/watcher/cap', cap, async ({ body }, reply) => output(reply, await capTask(exec, body)));
  taskWorkRoutes(app, machine, ended);
};

// Whether the installed command has another version than the last one seen, also by the app before this start, and keeps it.
// Setup checks stored without a version seen may be another command's, so the first version is new to them.
const newVersion = (stored: Machine['stored']): ((compat: CliCompat) => boolean) => {
  const last = stored.of('cli', z.string());
  const unknown = last.load() === null && stored.of('setup', z.unknown()).load() !== null;
  return ({ version }) => {
    const before = last.load()?.value;
    if (version === null || version === before) return false;
    last.begin()(version);
    return before !== undefined || unknown;
  };
};

// GET /api/setup/machine: the computer's agents. POST installs the plugin in them, then drops every kept answer, as a failed
// or stopped install may have done a part. GET /api/config/migration: what the rewrite of the config would change, read anew
// each time. POST /api/config/migrate rewrites it.
const machineRoutes = (
  app: FastifyInstance,
  { exec, version }: Pick<Machine, 'exec' | 'version'>,
  forget: () => void,
) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const { answer, output } = replies(version);
  routes.get('/api/setup/machine', read(BODIES.machineSetup), async (_req, reply) =>
    answer(reply, await machineSetup(exec)),
  );
  routes.post('/api/setup/machine', read(BODIES.output), async (_req, reply) => {
    const done = await machineInstall(exec).finally(forget);
    return output(reply, done);
  });
  routes.get('/api/config/migration', read(BODIES.configMigration), async (_req, reply) =>
    answer(reply, await configMigration(exec)),
  );
  routes.post('/api/config/migrate', read(BODIES.output), async (_req, reply) => {
    const done = await configMigrate(exec).finally(forget);
    return output(reply, done);
  });
};

// GET /api/cli/compat: the installed command's version against the app's, whose change calls `renewed`. POST /api/cli/update and /api/fix: the CLI's
// update, the only route that runs it, and its allowlisted fix actions; a successful update drops the kept answers that name
// what is installed (`installed`), a watcher start, stop or restart every one and a config fix those `stale` drops, so the next read is fresh.
const cliRoutes = (
  app: FastifyInstance,
  { exec, version, restart, stored }: Machine,
  {
    log,
    installed,
    others,
    stale,
    renewed,
  }: { log: (error: unknown) => void; stale: () => void; renewed: () => void } & Record<
    'installed' | 'others',
    Remembered<unknown>['reset'][]
  >,
): void => {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const { output, refuse } = replies(version);
  const isNew = newVersion(stored);
  routes.get('/api/cli/compat', read(BODIES.cliCompat), async () => {
    const compat = await cliCompatibility(exec, version);
    if (isNew(compat)) renewed();
    return compat;
  });
  const forgetAnswers = (): void => {
    for (const reset of [...installed, ...others]) reset(log);
    // Also the stored answers of a window, scope or clone this app was not asked for yet.
    stored.clear();
  };
  // An update that leaves the command at another version than the app restarts the app at that version, once the answer
  // that says so is sent.
  const update = async (reply: FastifyReply, rewrite: boolean) => {
    const done = await cliUpdate(exec, rewrite);
    if (!done.ok) return refuse(reply, done.refusal);
    for (const reset of installed) reset(log);
    const compat = await cliCompatibility(exec, version);
    // The answers dropped above are read anew once, not again for the version.
    isNew(compat);
    const target = compat.status === 'mismatch' && compat.version !== null ? extractCliVersion(compat.version) : null;
    const planned = target === null ? null : await restart(target);
    if (planned?.handOver !== undefined) reply.raw.once('finish', planned.handOver);
    return { output: done.value, restart: planned?.answer ?? null };
  };
  routes.post('/api/cli/update', read(BODIES.cliUpdated), async (_req, reply) => update(reply, false));
  // The same update after the owner's yes to the rewrite of the config, which the refusal of the one above named.
  routes.post('/api/cli/update/rewrite', read(BODIES.cliUpdated), async (_req, reply) => update(reply, true));
  machineRoutes(app, { exec, version }, forgetAnswers);
  // Only allowlisted, schema-checked cedarloom CLI fix actions reach the command line.
  const fix = { schema: { body: BODIES.fix, response: { 200: BODIES.output, ...ERRORS } } };
  routes.post('/api/fix', fix, async ({ body }, reply) => {
    const done = await runCliFix(exec, body);
    // A refused stop may have ended the watcher too, where only its model servers could not be read.
    if (['watcher-start', 'watcher-stop', 'watcher-restart'].includes(body.kind)) forgetAnswers();
    if (done.ok && body.kind === 'config-set') stale();
    return output(reply, done);
  });
};

// GET /api/tickets: every open ticket with where it stands, in one read kept like the overview's. GET /api/tickets/view: one
// ticket's text and blockers. POST /api/tickets/idea files a rough idea as one. POST /api/tickets/ready marks one ready, or to be refined first, and /unready takes back the
// labels that added. POST /api/watcher/hold holds one or lifts the hold. A write drops the kept list, so the next read is fresh.
const ticketRoutes = (
  app: FastifyInstance,
  machine: Machine,
  log: (error: unknown) => void,
): Remembered<unknown>['reset'] => {
  const { exec, stored, version } = machine;
  const tickets = lastAnswer(() => ticketList(exec), machine, stored.of('tickets', BODIES.tickets), {
    version: ofStore(machine),
  });
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const { answer, output, kept } = replies(version);
  routes.get('/api/tickets', read(BODIES.tickets), async (_req, reply) => kept(reply, await tickets()));
  const view = { schema: { querystring: TicketQuery, response: { 200: BODIES.ticket, ...ERRORS } } };
  routes.get('/api/tickets/view', view, async ({ query }, reply) => answer(reply, await ticketView(exec, query.issue)));
  // Files at once, for everyone the repository shows its issues. A stopped one may have filed it.
  const idea = { schema: { body: BODIES.ticketIdea, response: { 200: BODIES.output, ...ERRORS } } };
  routes.post('/api/tickets/idea', idea, async ({ body }, reply) => {
    const done = await ticketIdea(exec, body).finally(() => tickets.reset(log));
    return output(reply, done);
  });
  // Only a checked issue and label names reach the command line. A refused or stopped write may have done a part.
  const ready = { schema: { body: BODIES.ticketReady, response: { 200: BODIES.ticketAdded, ...ERRORS } } };
  routes.post('/api/tickets/ready', ready, async ({ body }, reply) => {
    const done = await ticketReady(exec, body).finally(() => tickets.reset(log));
    return answer(reply, done);
  });
  const unready = { schema: { body: BODIES.ticketUnready, response: { 200: BODIES.output, ...ERRORS } } };
  routes.post('/api/tickets/unready', unready, async ({ body }, reply) => {
    const done = await ticketUnready(exec, body).finally(() => tickets.reset(log));
    return output(reply, done);
  });
  // A hold keeps an issue from starting until it is lifted: only a checked issue reaches the command line.
  const hold = { schema: { body: BODIES.hold, response: { 200: BODIES.held, ...ERRORS } } };
  routes.post('/api/watcher/hold', hold, async ({ body }, reply) => {
    const done = await holdIssue(exec, body).finally(() => tickets.reset(log));
    return answer(reply, done);
  });
  return tickets.reset;
};

// The version of the watcher's store, by which an answer read from it is renewed.
const ofStore =
  ({ watcher }: Machine) =>
  (): string | null =>
    storeVersion(watcher);

// GET /api/projects: GitHub's state of every watched repository, in one read kept like the overview's. GET /api/projects/settings:
// one repository's settings with their config layers. POST /api/projects/setting: sets or removes one of its own `repos` entry;
// its work mode stands in the watch list too, which `stale` drops.
const projectRoute = (
  app: FastifyInstance,
  machine: Machine,
  repos: Remembered<WatchedClones>,
  stale: () => void,
): Remembered<ProjectStates> => {
  const { exec, execIn, stored, version } = machine;
  // The watch list's warning that it could not list an owner's repositories stays with the answer.
  const projects = lastAnswer(
    async () => {
      // The answer counts as read now, so the list behind it is a recent one too.
      const listing = repos(60);
      const clones = listing.then(({ answer: list }) => {
        const roots = list.ok ? changeRoots(list.value.repos, rootOf) : [];
        return new Map(roots.map(({ repo, root }) => [repo, execIn(root)]));
      });
      // Both commands run at once, as each takes a good part of a second.
      const [{ answer: listed, failure }, states] = await Promise.all([listing, projectStates(exec, clones)]);
      if (!listed.ok) return listed;
      if (failure !== null) return { ok: false, refusal: failure };
      if (!states.ok) return states;
      return { ok: true, value: { ...states.value, findings: [...listed.value.findings, ...states.value.findings] } };
    },
    machine,
    stored.of('projects', BODIES.projects),
    { version: ofStore(machine) },
  );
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

// When the user config was last written, undefined without one.
const writtenAt = ({ userConfig }: Machine): number | undefined =>
  statSync(userConfig, { throwIfNoEntry: false })?.mtimeMs;

// GET /api/config, the comparison of the user config, kept until that config is written; answers its reset.
const configRoute = (
  app: FastifyInstance,
  machine: Machine,
  log: (error: unknown) => void,
): Remembered<unknown>['reset'] => {
  const { exec, stored, version } = machine;
  let seen = writtenAt(machine);
  const { kept } = replies(version);
  const compare = lastAnswer(() => configCompare(exec), machine, stored.of('config', BODIES.config));
  app.withTypeProvider<ZodTypeProvider>().get('/api/config', read(BODIES.config), async (_req, reply) => {
    const now = writtenAt(machine);
    // A config that is gone leaves the kept one, as the page keeps what it showed.
    if (now !== undefined && now !== seen) {
      seen = now;
      compare.reset(log);
    }
    return kept(reply, await compare());
  });
  return compare.reset;
};

// GET /api/overview and GET /api/pulls, the owner's open pull requests, each kept, their /rows, what the files of this machine hold of them before the first answer, and GET /api/pulls/view, one of them; the resets of the kept.
const pullRoutes = (app: FastifyInstance, machine: Machine): Remembered<unknown>['reset'][] => {
  const { exec, stored, version } = machine;
  const { answer, kept } = replies(version);
  const overview = lastAnswer(() => watcherOverview(exec), machine, stored.of('overview', BODIES.overview), {
    version: ofStore(machine),
  });
  const pulls = lastAnswer(() => pullList(exec), machine, stored.of('pulls', BODIES.pulls), {
    version: ofStore(machine),
  });
  // Only a checked reference reaches the command line.
  const view = { schema: { querystring: PullQuery, response: { 200: BODIES.pull, ...ERRORS } } };
  app
    .withTypeProvider<ZodTypeProvider>()
    .get('/api/overview', read(BODIES.overview), async (_req, reply) => kept(reply, await overview()))
    .get('/api/overview/rows', read(BODIES.overview), async (_req, reply) =>
      kept(reply, await overview.orRows(() => watcherOverview(exec, true))),
    )
    .get('/api/pulls', read(BODIES.pulls), async (_req, reply) => kept(reply, await pulls()))
    .get('/api/pulls/rows', read(BODIES.pulls), async (_req, reply) =>
      kept(reply, await pulls.orRows(() => pullList(exec, true))),
    )
    .get('/api/pulls/view', view, async ({ query }, reply) => answer(reply, await pullView(exec, query.ref)));
  return [overview.reset, pulls.reset];
};

// GET /api/todo, the owner's steps, kept, and GET /api/todo/rows, those the files of this machine give before the first answer.
// `fresh` waits for a read begun after the request. `waiting` takes the steps of each read, and when it began.
const stepsRoutes = (
  app: FastifyInstance,
  machine: Machine,
  waiting: (steps: OwnerSteps['steps'], begun: number) => void,
  log: (error: unknown) => void,
): Remembered<unknown>['reset'] => {
  const { exec, stored, version } = machine;
  const { kept } = replies(version);
  const steps = async () => {
    const begun = machine.now();
    const done = await ownerSteps(exec);
    if (done.ok) waiting(done.value.steps, begun);
    return done;
  };
  const todo = lastAnswer(steps, machine, stored.of('todo', BODIES.steps), {
    version: ofStore(machine),
  });
  const querystring = z.strictObject({ fresh: z.literal('1').optional() });
  app
    .withTypeProvider<ZodTypeProvider>()
    .get('/api/todo', { schema: { querystring, ...read(BODIES.steps).schema } }, async ({ query }, reply) => {
      if (query.fresh !== undefined) await todo.renew(log);
      return kept(reply, await todo());
    })
    .get('/api/todo/rows', read(BODIES.steps), async (_req, reply) =>
      kept(reply, await todo.orRows(() => ownerSteps(exec, true))),
    );
  return todo.reset;
};

// How long the setup checks last: cedarloom doctor starts hundreds of processes and reads each repository's settings at GitHub.
const SETUP_LASTS = 6 * 60 * 60_000;

// GET /api/setup, the checks of cedarloom doctor, kept until the user config is written, for SETUP_LASTS at most, and POST
// /api/setup/again, which reads them now, once for all that ask meanwhile, and answers that read's checks or its refusal.
const setupRoutes = (
  app: FastifyInstance,
  machine: Machine,
  log: (error: unknown) => void,
): Remembered<SetupChecks> => {
  const { exec, stored, version } = machine;
  const { kept, refuse } = replies(version);
  const setup = lastAnswer(() => setupChecks(exec), machine, stored.of('setup', BODIES.setup), {
    version: () => String(writtenAt(machine)),
    lasts: SETUP_LASTS,
  });
  let renewing: Promise<void> | undefined;
  app
    .withTypeProvider<ZodTypeProvider>()
    .get('/api/setup', read(BODIES.setup), async (_req, reply) => kept(reply, await setup()))
    .post('/api/setup/again', read(BODIES.setup), async (_req, reply) => {
      renewing ??= setup.renew(log).finally(() => {
        renewing = undefined;
      });
      await renewing;
      // Waits for the read that a change meanwhile started in its place.
      const done = await setup(0);
      return done.failure === null ? kept(reply, done) : refuse(reply, done.failure);
    });
  return setup;
};

// What drops `kept` answers, so their next read is fresh.
const dropping = (log: (error: unknown) => void, kept: readonly Pick<Remembered<unknown>, 'reset'>[]) => (): void =>
  kept.forEach(({ reset }) => reset(log));

// POST /api/queue/add, /api/queue/move and /api/queue/remove: put an issue into the local queue, move it there and take it out.
const queueEditRoutes = (app: FastifyInstance, { exec, version }: Machine): void => {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const { refuse, answer } = replies(version);
  // The queue after the edit: its entries show it at once, its start order after the watcher's next poll.
  const after = async (reply: FastifyReply, edited: Awaited<ReturnType<typeof queueMove>>) =>
    edited.ok ? answer(reply, await startQueue(exec)) : refuse(reply, edited.refusal);
  // Only a checked issue and position reach the command line.
  const place = { schema: { body: BODIES.move, response: { 200: BODIES.queue, ...ERRORS } } };
  routes.post('/api/queue/add', place, async ({ body }, reply) => after(reply, await queueAdd(exec, body)));
  routes.post('/api/queue/move', place, async ({ body }, reply) => after(reply, await queueMove(exec, body)));
  const remove = { schema: { body: BODIES.unqueue, response: { 200: BODIES.queue, ...ERRORS } } };
  routes.post('/api/queue/remove', remove, async ({ body }, reply) => after(reply, await queueRemove(exec, body)));
};

// A read of the tasks of a window.
const inWindow = <T extends z.ZodType>(body: T) => ({
  schema: { querystring: TaskWindow, response: { 200: body, ...ERRORS } },
});

// Only a checked window, repository, number and time reach the command line.
const taskRoutes = (app: FastifyInstance, { exec, version }: Machine): void => {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const { answer } = replies(version);
  routes.get('/api/tasks', inWindow(BODIES.tasks), async ({ query }, reply) =>
    answer(reply, await taskList(exec, query)),
  );
  routes.get('/api/tasks/names', inWindow(BODIES.taskNames), async ({ query }, reply) =>
    answer(reply, await taskNames(exec, query)),
  );
  routes.get('/api/tasks/tokens', inWindow(BODIES.taskTokens), async ({ query }, reply) =>
    answer(reply, await taskTokens(exec, query)),
  );
  const opened = { schema: { querystring: TaskQuery, response: { 200: BODIES.taskOpened, ...ERRORS } } };
  routes.get('/api/tasks/opened', opened, async ({ query }, reply) => answer(reply, await taskOpened(exec, query)));
};

/**
 * The watcher routes and the bench routes:
 * GET /api/config, /api/agents, /api/thresholds, /api/inventory, /api/todo,
 * /api/watcher/repos, /api/overview, /api/pulls, /api/pulls/view, /api/projects, /api/queue, /api/setup, /api/tasks, /api/tasks/names, /api/tasks/tokens, /api/tasks/opened, /api/cost,
 * /api/metrics, /api/report, /api/scores, /api/score/estimate, /api/score/unscored, /api/improvements, /api/mishaps, /api/features, /api/accounts, /api/watcher/runs, /api/resources, /api/resources/past and
 * /api/logs (the watcher's log lines of a window and least level), /api/choices, /api/choices/as, /api/bench/runs and a run or
 * a try below it, /api/bench/suites and /api/bench/candidate: the reads of the cedarloom command.
 * The accounts, config, todo, repos, overview, pulls, projects, tickets, setup, cost, report and bench suggestion reads take seconds, most of them crawling GitHub: they answer at
 * once with their last answer, after a start with the one stored before it, and start a fresh read at most once a minute.
 * A write or the end of a command the page follows drops the kept accounts, an add to a bench suite the kept suggestions.
 * The overview, pulls, todo and projects reads take what the watcher's polls store, and start one as that changes, not before.
 * The setup read starts one as the user config or the installed command's version changes, after 6 hours and at POST /api/setup/again.
 * /api/overview/rows, /api/pulls/rows and /api/todo/rows give their rows before that, from the files of this machine.
 * What decides a merge or starts work never comes from such an answer: a write reads the watch list anew, and each command it
 * runs reads the state it changes itself. The queue, the tasks, one pull request, gates, runs, health and models are read live.
 * GET /api/tickets, /api/tickets/view and POST /api/tickets/idea, /api/tickets/ready and /api/tickets/unready: the open tickets,
 * one of them, a new one from a rough idea, and the ready label on and off (ticketRoutes).
 * POST /api/watcher/stop: ends one job of a task, whose running step is lost. POST /api/watcher/tell: stops one and has the
 * watcher continue it with the user's note. POST /api/watcher/take takes a task from its worker, /api/watcher/handback gives it
 * back. POST /api/watcher/retry: starts a failed ticket again or gives a stopped pull
 * request one more follow-up.
 * POST /api/watcher/poll, /api/watcher/mode, /api/projects/setting and /api/queue/add, move and remove: the commands that change only
 * the local watcher and its queue. POST /api/bench/add: adds a task to a bench suite of a scope. POST /api/bench/plan and
 * /api/bench/run: plan and start a bench run of picked tasks and configurations. POST stop, again and rescore below /api/bench/runs/<run>: stop a
 * running one, run it once more and grade its tries again. POST /api/score: grades the due
 * jobs of one or more tasks with the rubric judge. POST /api/score/mine and /api/score/wrong: keep the owner's own score of a
 * task and their verdict on a judge's row. POST /api/features/switch: turns a feature on or off in a config scope. The
 * routes below /api/held keep the owner's answers for 10 seconds (held-answers.ts). Returns what drops the kept answers a
 * write of the config changes.
 */
export const watcherRoutes = (
  app: FastifyInstance,
  machine: Machine,
  repos: Remembered<WatchedClones>,
  log: (error: unknown) => void,
): (() => void) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const { exec } = machine;
  const { answer } = replies(machine.version);
  const lists = watchLists(machine, repos);
  const clones = inClones(machine, lists);
  const resetCompare = configRoute(app, machine, log);
  agentRoutes(app, machine, clones);
  triggerRoutes(app, machine, lists);
  const accounts = accountsRoute(app, machine, log);
  extensionRoutes(app, { ...machine, spawn: accounts.spawn });
  routes.get('/api/inventory', read(BODIES.inventory), async (_req, reply) => answer(reply, await inventory(exec)));
  const resetSteps = stepsRoutes(app, machine, (steps, begun) => waiting(steps, begun), log);
  const waiting = heldAnswerRoutes(app, machine, { stale: () => resetSteps(log), log });
  const resetPulls = pullRoutes(app, machine);
  const projects = projectRoute(app, machine, repos, () => staleRepos());
  // The projects are read from the watch list.
  const staleRepos = dropping(log, [repos, projects]);
  projectChangeRoutes(app, machine, () => staleRepos());
  routes.get('/api/queue', read(BODIES.queue), async (_req, reply) => answer(reply, await startQueue(exec)));
  const setup = setupRoutes(app, machine, log);
  taskRoutes(app, machine);
  // Only a window and a level of the fixed lists reach the command line.
  const logs = { schema: { querystring: LogQuery, response: { 200: BODIES.logs, ...ERRORS } } };
  routes.get('/api/logs', logs, async ({ query }, reply) => answer(reply, await logLines(exec, query)));
  const staleConfig = dropping(log, [repos, projects, setup]);
  const installed = [resetCompare, resetSteps, setup.reset];
  const others = [...resetPulls, projects.reset, repos.reset, accounts.reset, ticketRoutes(app, machine, log)];
  controlRoutes(app, machine, { repos, projects, ended: () => resetPulls.forEach((reset) => reset(log)) }, log);
  // Pages that show the old checks read them again only once told.
  const renewed = (): void => void setup.renew(log).then(() => machine.answered.emit('installed'));
  cliRoutes(app, machine, { log, stale: staleConfig, installed, others, renewed });
  measureRoutes(app, machine, others);
  for (const add of [kaizenRoutes, kaizenRunRoutes, checkRoutes, proposalRoutes, deliveryRoutes]) add(app, machine);
  attentionRoutes(app, machine);
  modelRoutes(app, machine);
  journalRoutes(app, machine);
  others.push(benchAddRoutes(app, machine, lists, log));
  for (const add of [flowRoutes, benchRoutes, benchRunRoutes, guardRulesRoutes, ruleTextRoutes, branchRulesRoutes])
    add(app, machine, lists);
  sharedFileRoute(app, machine, lists);
  featureRoutes(app, machine, clones);
  settingsRoutes(app, machine, { clones, repos, stale: staleRepos, reset: installed });
  usageRoutes(app, machine);
  choiceRoutes(app, machine);
  queueEditRoutes(app, machine);
  return staleConfig;
};
