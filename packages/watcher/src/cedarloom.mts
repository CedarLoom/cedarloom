// The watcher (docs/watcher/index.md): polls the open pull requests, security alerts and, where the default trigger implement is on, ready issues of the watched repositories
// (every repository its own entry watches and every one of a watched owner it can push to), starts follow-up workers and flow runs
// through the configured session provider, merges on green CI where the config allows it, cleans up daily, and stops
// everything on `stop`; `end` ends the watcher alone, and the next start picks up its running workers from jobs.json. A supervisor runs
// it and starts it again after an end no stop asked for (supervisor.mts); the user's service manager runs the supervisor and starts it
// again after a kill or a reboot (service.mts). No agent runs until a worker starts. SIGUSR1 (`poll`) wakes
// it early, as a change does, and that poll reads the ready issues too.
// Usage: node cedarloom.mts start [--debug] | stop | end | status [--full] | resources [--since <t>] | memory | list | poll | cap <owner/repo#n|KEY-n> <tokens|x2|unlimited>
//   | logs [--since <t>] [--level <level>] [-n <lines>] | sensitive <json> | clones <json> | pages <json> | actions --since <t>
//   | overview --since <t>
import type { LogLevel } from '@cedarloom/shared/log';

// Each subcommand loads its own module alone, compiled code from the cache: one that only reads loads nothing of the poll (poll/).
await import('@cedarloom/shared/compile-cache').catch(() => {});
const { loader, log, logAt, message } = await import('./common.mts');
const { LEVELS } = await import('@cedarloom/shared/log');
const { onHistoryCut, onRateLimit } = await import('@cedarloom/providers/registry');
onRateLimit((line) => log(line, 'warn'));
onHistoryCut((line) => log(line, 'warn'));

const read = () => import('./commands/read.mts');
type Command = { takes: (rest: string[]) => boolean; run: (rest: string[]) => unknown };
const none = (rest: string[]) => !rest.length;
const one = (rest: string[]) => rest.length === 1;
const any = () => true;
// The log level start passes on to the supervisor and the supervisor to the watcher; without one, the user config's watch.logLevel.
const isLevel = (rest: string[]) => none(rest) || (one(rest) && (LEVELS as readonly string[]).includes(rest[0]!));
const levelOf = ([level]: string[]) => (level as LogLevel | undefined) ?? loader().watch.logLevel;
const since = (rest: string[]) => rest.length === 2 && rest[0] === '--since';
// Each gives the JSON it prints; run, supervise and intake, the watcher's own processes, print nothing.
const COMMANDS: Record<string, Command> = {
  run: { takes: isLevel, run: async (rest) => (await import('./poll/loop.mts')).run(levelOf(rest)) },
  supervise: { takes: isLevel, run: async (rest) => (await import('./commands/start.mts')).superviseWatcher(levelOf(rest)) },
  intake: { takes: isLevel, run: async (rest) => (await import('./intake.mts')).runIntake(levelOf(rest)) },
  chat: { takes: one, run: async ([act = '']) => (await import('./chat-acts.mts')).doAct(JSON.parse(act)) },
  start: { takes: (rest) => none(rest) || (one(rest) && rest[0] === '--debug'), run: async (rest) => (await import('./commands/start.mts')).start(one(rest)) },
  stop: { takes: none, run: async () => (await import('./commands/stop.mts')).stop() },
  end: { takes: none, run: async () => (await import('./commands/stop.mts')).end() },
  status: { takes: (rest) => none(rest) || (one(rest) && rest[0] === '--full'), run: async (rest) => (one(rest) ? (await read()).fullStatus() : (await read()).status()) },
  resources: { takes: (rest) => none(rest) || since(rest), run: async ([, from]) => (await read()).resourcesSince(from) },
  memory: { takes: none, run: async () => (await import('./memory-use.mts')).memory() },
  list: { takes: none, run: async () => (await read()).list() },
  logs: { takes: any, run: async (rest) => (await read()).logs(rest) },
  sensitive: { takes: one, run: async ([input = '']) => (await read()).sensitive(input) },
  clones: { takes: one, run: async ([input = '']) => (await read()).clones(input) },
  pages: { takes: one, run: async ([input = '']) => (await read()).pages(input) },
  actions: { takes: since, run: async ([, from = '']) => (await read()).actions(from) },
  overview: { takes: since, run: async ([, from = '']) => (await read()).overview(from) },
  poll: { takes: none, run: async () => (await import('./commands/wake.mts')).wakeNow() },
  cap: { takes: (rest) => rest.length === 2, run: async ([entry = '', value = '']) => (await import('./commands/cap.mts')).capCommand(entry, value) },
  queue: { takes: any, run: async (rest) => (await import('./commands/queue.mts')).queueCommand(rest) },
  batch: { takes: any, run: async (rest) => (await import('./batch-command.mts')).batchCommand(rest) },
  model: { takes: any, run: async (rest) => (await import('./commands/model.mts')).modelCommand(rest) },
  attention: { takes: any, run: async (rest) => (await import('./commands/attention.mts')).attentionCommand(rest) },
  take: { takes: one, run: async ([entry = '']) => (await import('./commands/take.mts')).takeCommand(entry) },
  handback: { takes: any, run: async (rest) => (await import('./commands/take.mts')).handbackCommand(rest) },
  tell: { takes: any, run: async (rest) => (await import('./commands/take.mts')).tellCommand(rest) },
  retry: { takes: any, run: async (rest) => (await import('./commands/retry.mts')).retryCommand(rest) },
  gate: { takes: any, run: async (rest) => (await import('./commands/gate.mts')).gateCommand(rest) },
  cancel: { takes: (rest) => one(rest) || (rest.length === 3 && rest[1] === '--job'), run: async ([entry = '', , job]) => (await import('./commands/cancel.mts')).cancelCommand(entry, job) },
  clean: { takes: (rest) => none(rest) || (one(rest) && rest[0] === '--dry-run'), run: async (rest) => { const { cleanNow, cleanPlan } = await import('./commands/clean.mts'); return one(rest) ? { rows: cleanPlan() } : cleanNow(); } },
};

try {
  const [name = '', ...rest] = process.argv.slice(2);
  const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
  if (!command?.takes(rest)) throw new Error((await import('./commands/usage.mts')).USAGE);
  // A log line that a full disk or a closed pipe takes no more is lost, and the watcher and its supervisor go on.
  if (['run', 'supervise', 'intake'].includes(name)) process.stdout.on('error', () => {});
  // Any other command's stdout is its JSON answer.
  else logAt('info', (line) => console.error(line));
  const out = await command.run(rest);
  if (out !== undefined) console.log(JSON.stringify(out));
} catch (e) {
  console.error(message(e));
  process.exitCode = 2;
}
