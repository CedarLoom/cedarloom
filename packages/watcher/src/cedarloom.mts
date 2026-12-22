// The watcher (docs/watcher/index.md): polls the open pull requests, security alerts and, where the default trigger build is on, ready issues of the watched repositories
// (every repository with a watch entry and every repository of watch.owners it can push to), starts follow-up, fix and build workers, flow runs and the
// weekly analysis through the configured session provider, merges on green CI where the config allows it, cleans up daily, and stops
// everything on `stop`; `end` ends the watcher alone, and the next start picks up its running workers from jobs.json. A supervisor runs
// it and starts it again after an end no stop asked for (supervisor.mts); the user's service manager runs the supervisor and starts it
// again after a kill or a reboot (service.mts). No agent runs until a worker starts. SIGUSR1 (`poll`) wakes
// it early, as a change does, and that poll reads the ready issues too.
// Usage: node cedarloom.mts start [--debug] | stop | end | status | resources [--since <t>] | list | poll | cap <owner/repo#n|KEY-n> <tokens|x2|unlimited>
//   | logs [--since <t>] [--level <level>] [-n <lines>] | sensitive <json> | clones <json> | actions --since <t>
import { realpathSync } from 'node:fs';
import { actionCounts } from '@cedarloom/guard/action-log';
import { onRateLimit } from '@cedarloom/providers/registry';
import { LEVELS, type LogLevel } from '@cedarloom/shared/log';
import { BATCH_USAGE, batchCommand } from './batch-command.mts';
import { attentionCommand } from './commands/attention.mts';
import { cancelCommand } from './commands/cancel.mts';
import { capCommand } from './commands/cap.mts';
import { cleanNow, cleanPlan } from './commands/clean.mts';
import { gateCommand } from './commands/gate.mts';
import { modelCommand } from './commands/model.mts';
import { queueCommand } from './commands/queue.mts';
import { clones, list, logs, sensitive, status } from './commands/read.mts';
import { SELF, start, superviseWatcher } from './commands/start.mts';
import { end, stop } from './commands/stop.mts';
import { handbackCommand, takeCommand } from './commands/take.mts';
import { ATTENTION_USAGE, CANCEL_USAGE, CAP_USAGE, GATE_USAGE, HANDBACK_USAGE, MODEL_USAGE, QUEUE_USAGE, TAKE_USAGE } from './commands/usage.mts';
import { wakeNow } from './commands/wake.mts';
import { loader, log, message, RESOURCES } from './common.mts';
import { run } from './poll/loop.mts';
import { resources } from './records/watcher-process.mts';
import { pastReadings } from './resources.mts';
import { since as sinceOf } from './tasks.mts';

onRateLimit((line) => log(line, 'warn'));

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(SELF); } catch { return false; } };
if (isMain()) {
  const [command = '', ...rest] = process.argv.slice(2);
  const usage = new Error(`usage: cedarloom.mts start [--debug] | stop | end | status | resources [--since <t>] | list | poll | ${CAP_USAGE} | ${QUEUE_USAGE} | ${BATCH_USAGE} | ${MODEL_USAGE} | ${ATTENTION_USAGE} | ${TAKE_USAGE} | ${HANDBACK_USAGE} | ${GATE_USAGE} | ${CANCEL_USAGE} | logs [--since <t>] [--level <level>] [-n <lines>] | sensitive <json> | clones <json> | clean [--dry-run] | actions --since <t>`);
  // The log level start passes on to the supervisor and the supervisor to the watcher; without one, the user config's watch.logLevel.
  const level = () => {
    if (!rest.length) return loader([]).watch.logLevel;
    const [l = ''] = rest;
    if (rest.length !== 1 || !(LEVELS as readonly string[]).includes(l)) throw usage;
    return l as LogLevel;
  };
  try {
    const commands: Record<string, () => unknown> = { stop, end, status, resources, list, poll: wakeNow };
    if (command === 'run') await run(level());
    else if (command === 'supervise') await superviseWatcher(level());
    else if (command === 'start' && (!rest.length || (rest.length === 1 && rest[0] === '--debug'))) console.log(JSON.stringify(start(rest.length === 1)));
    else if (command === 'cap' && rest.length === 2) console.log(JSON.stringify(capCommand(rest[0] ?? '', rest[1] ?? '')));
    else if (command === 'queue') console.log(JSON.stringify(queueCommand(rest)));
    else if (command === 'batch') console.log(JSON.stringify(batchCommand(rest)));
    else if (command === 'model') console.log(JSON.stringify(modelCommand(rest)));
    else if (command === 'attention') console.log(JSON.stringify(attentionCommand(rest)));
    else if (command === 'take' && rest.length === 1) console.log(JSON.stringify(takeCommand(rest[0] ?? '')));
    else if (command === 'handback') console.log(JSON.stringify(handbackCommand(rest)));
    else if (command === 'gate') console.log(JSON.stringify(gateCommand(rest)));
    else if (command === 'cancel' && rest.length === 1) console.log(JSON.stringify(cancelCommand(rest[0] ?? '')));
    else if (command === 'logs') console.log(JSON.stringify(logs(rest)));
    else if (command === 'resources' && rest.length === 2 && rest[0] === '--since') console.log(JSON.stringify({ ...resources(), past: pastReadings(RESOURCES, sinceOf(rest[1] ?? '')) }));
    else if (command === 'sensitive' && rest.length === 1) console.log(JSON.stringify(sensitive(rest[0] ?? '')));
    else if (command === 'actions' && rest.length === 2 && rest[0] === '--since') console.log(JSON.stringify(actionCounts(sinceOf(rest[1] ?? ''))));
    else if (command === 'clean' && !rest.length) console.log(JSON.stringify(cleanNow()));
    else if (command === 'clean' && rest.length === 1 && rest[0] === '--dry-run') console.log(JSON.stringify({ rows: cleanPlan() }));
    else if (command === 'clones' && rest.length === 1) console.log(JSON.stringify(clones(rest[0] ?? '')));
    else if (!rest.length && Object.hasOwn(commands, command)) console.log(JSON.stringify(commands[command]?.()));
    else throw usage;
  } catch (e) {
    console.error(message(e));
    process.exitCode = 2;
  }
}
