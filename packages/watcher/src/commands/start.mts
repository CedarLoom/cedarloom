// The subcommands start and supervise: the watcher's supervisor, by the user's service manager or as a detached process.
import { spawn } from 'node:child_process';
import { chmodSync, closeSync, mkdirSync, openSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { intakeText } from '@cedarloom/config/config';
import { userFile } from '@cedarloom/config/files';
import { notice } from '@cedarloom/contracts/notify';
import { startTime } from '@cedarloom/shared/lock';
import { type LogLevel } from '@cedarloom/shared/log';
import { CLONES, DIR, isUp, lead, loader, log, logAt, message, VERSION, type Watcher, WATCHER, writeJson } from '../common.mts';
import { alive, clearStopIntent, hasLiveStopIntent, readOwn, SUPERVISOR, type TargetProc, writeStopIntent } from '../records/watcher-process.mts';
import { lackingTokens } from '../provider-tokens.mts';
import { environment, foreign, gives, load, manager, word } from '../service.mts';
import { lasting, supervise, took } from '../supervisor.mts';

// How long start waits for the supervisor it started to name itself.
const START_WAIT = 30_000;
// The watcher's script, which the supervisor and the service run.
const SELF = fileURLToPath(new URL('../cedarloom.mts', import.meta.url));
const NODE = lasting(process.execPath);

// A notice to the owner from the supervisor, whose watcher does not stay up to send one.
async function tell(line: string) {
  try {
    const [{ notify }, { extensionNotify }, { chatNotify }] = await Promise.all([import('@cedarloom/providers/notify/registry'), import('@cedarloom/extensions/notify'), import('../chat.mts')]);
    await notify(notice('watcher ends', `CedarLoom: ${line}.`), userFile(process.env), log, extensionNotify, chatNotify);
  } catch (e) { log(`the owner not told of it: ${message(e)}`, 'error'); }
}

// How often the supervisor looks whether the user config's hooks or chat changed.
const HOOKS_GAP = 5_000;
// The intake (intake.mts) beside the watcher, while the user config names a sender of alerts (hooks) or a chat service (chat), started anew
// once they change. A user config that cannot be read changes nothing.
function superviseIntake(level: LogLevel) {
  let was = '', intake: ReturnType<typeof supervise> | null = null, turn = Promise.resolve();
  const end = async () => { intake?.stop(); await intake?.done; intake = null; };
  const follow = async () => {
    let now: string;
    try { now = intakeText(JSON.parse(readFileSync(userFile(process.env), 'utf8'))); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return; now = ''; }
    if (now === was) return;
    was = now;
    // The port is free again once the one before ended.
    await end();
    if (now) intake = supervise(NODE, [SELF, 'intake', level], (line) => log(line, 'error'), undefined, undefined, (line) => void tell(line), 'intake');
  };
  const look = () => { turn = turn.then(follow); };
  look();
  const timer = setInterval(look, HOOKS_GAP);
  return { stop: async () => { clearInterval(timer); await turn; await end(); } };
}

// The supervisor at level, which it passes to the watcher. Its own end and each end of the watcher make an error line, so every level
// but off logs them.
export async function superviseWatcher(level: LogLevel) {
  logAt(level);
  const at = new Date().toISOString();
  process.env[SUPERVISOR] = `${process.pid} ${at}`;
  let ended = false;
  const end = (why: string) => {
    if (ended) return;
    ended = true;
    log(`supervisor ended: ${why} after ${took(process.uptime() * 1000)}, ${alive()}`, 'error');
  };
  process.on('exit', (code) => end(`exit code ${code}`));
  // Set before the watcher starts: until then a signal only keeps it from starting. The supervisor ends once its watcher has.
  // Under a user service manager (launchd or systemd), an unplanned SIGTERM to the supervisor is a machine shutdown or service stop.
  const selfProc: TargetProc = { pid: process.pid, started: startTime(process.pid) ?? '' };
  let stopped = false;
  let stop = () => { stopped = true; };
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(signal, () => {
    if (signal === 'SIGTERM' && process.env['CEDARLOOM_SERVICE'] && !hasLiveStopIntent()) writeStopIntent('shutdown', [selfProc]);
    end(`signal ${signal}`);
    stop();
  });
  // A watcher whose supervisor was killed runs on, and the service's manager started this one: two watchers would poll at once.
  const before = readOwn<Watcher>(WATCHER);
  const left = isUp(before) ? before : null;
  // The supervisor names itself in watcher.json, with a watcher left running; the last poll of the watcher before stays, so the new
  // one counts the time since as unwatched.
  const record = () => {
    const w = readOwn<Watcher>(WATCHER);
    const kept = left && isUp(left) ? { pid: left.pid, started: left.started, ...(left.level === undefined ? {} : { level: left.level }) } : {};
    // A full disk keeps no watcher from starting: its cleanup is what frees some.
    try { writeJson(WATCHER, { ...(w?.polled === undefined ? {} : { polled: w.polled }), level, version: VERSION, ...kept, supervisor: { ...selfProc, at } }); } catch (e) { log(`watcher.json not written: ${message(e)}`, 'error'); }
  };
  record();
  const intake = superviseIntake(level);
  try {
    if (left) {
      const leftTarget: TargetProc = { pid: left.pid, started: left.started };
      log(`supervisor: the watcher ${left.pid} of an ended supervisor runs; it ends after its poll, then this supervisor starts the watcher`, 'error');
      writeStopIntent('handover', [leftTarget]);
      try { process.kill(left.pid, 'SIGTERM'); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ESRCH') throw e; }
      while (!stopped && isUp(left)) await new Promise((resolve) => setTimeout(resolve, 1000));
      // Keep the handover intent while the orphan still polls so it logs planned (handover) when it handles SIGTERM.
      if (!isUp(left)) clearStopIntent([leftTarget]);
      if (stopped) return;
      // Its end wrote watcher.json.
      record();
    }
    const s = supervise(NODE, [SELF, 'run', level], (line) => log(line, 'error'), undefined, () => `, ${alive()}`, (line) => void tell(line));
    stop = s.stop;
    await s.done;
  } finally {
    await intake.stop();
    if (!left || !isUp(left)) clearStopIntent([selfProc]);
  }
}

// The permission modes in which a worker runs unattended, asking nobody before it acts.
const UNATTENDED_MODES = ['auto', 'dontAsk', 'bypassPermissions'];

// Starts the supervisor at the user config's watch.logLevel, or with debug at debug: under the user's service manager (service.mts),
// else in the background, where a reboot or a killed supervisor leaves the watcher down. Its answer warns while unattended workers run
// without a sandbox. A running watcher of another version is named (other) and left: the command replaces it. While the manager's service
// serves another state folder it starts nothing, before that replacement too, and names the command that runs this watcher beside it; nor does
// it while the token of a watched provider reaches the watcher neither by its environment nor by reference (lackingTokens).
export function start(debug: boolean) {
  // Reads the user config once, so a bad config or loader fails here and not in the log.
  const cfg = loader(), { watch, sandbox, workerPermissionMode } = cfg;
  const warning = sandbox === 'none' && UNATTENDED_MODES.includes(workerPermissionMode) ? { warning: `warning: sandbox is none and workerPermissionMode is ${workerPermissionMode}: unattended workers reach your whole account (home folder, SSH keys, other repositories)` } : {};
  // The cedarloom state folder (the watcher's and the providers' files) and the clones (with the worktrees beside them) hold private
  // repository names, issues, source and briefs: their owner's only.
  for (const dir of [DIR, CLONES]) mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(join(DIR, '..'), 0o700);
  chmodSync(CLONES, 0o700);
  const w = readOwn<Watcher>(WATCHER);
  // shortcut: two starts in the same second can both pass this check; take a lock file if that happens.
  const running = lead(w);
  if (running && w?.version === VERSION) throw new Error(`a watcher runs already (process ${running.pid})`);
  const level = debug ? 'debug' : watch.logLevel;
  const service = manager();
  const kept = service.kind && foreign(service.kind, DIR);
  if (kept) throw new Error(`not started: ${kept}. To run this watcher beside it, in the foreground: ${running ? `${environment(DIR)} cedarloom stop, then ` : ''}cd ${word(DIR)} && ${environment(DIR)} ${word(NODE)} ${word(SELF)} supervise ${level}`);
  const { kind } = service;
  const lacking = lackingTokens(cfg, (variable) => (kind ? gives(kind, variable) : Boolean(process.env[variable])), kind !== null);
  if (lacking.length) throw new Error(`not started: ${lacking.join('; ')}`);
  if (running) return { other: `${w?.version ?? 'of an earlier version'} (process ${running.pid})` };
  const log = join(DIR, 'watcher.log');
  // In the state folder: a watcher started inside a worktree would count as a process working in it (staleSession). The service file
  // names this node and plugin folder; cedarloom update restarts through start, which writes it again.
  if (service.kind) return { ...load(service.kind, [NODE, SELF, 'supervise', level], DIR, log), log, ...warning };
  const out = openSync(log, 'a');
  // Without the Orca session tag of the agent session that starts it: Orca signals every process that carries it when it closes that
  // session, which would end the supervisor, the watcher and its workers with it.
  const env = { ...process.env };
  delete env['ORCA_PROVIDER_TREE'];
  // Nor with a worker's temp folder, by which the worker's end finds what it left (endLeftovers) and which goes with its job:
  // session/<provider>/<job>/tmp in any state folder, as that worker's may not be this watcher's.
  if (/[\\/]session[\\/][^\\/]+[\\/][0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}[\\/]tmp([\\/]|$)/.test(env['TMPDIR'] ?? '')) delete env['TMPDIR'];
  const child = spawn(process.execPath, [SELF, 'supervise', level], { cwd: DIR, env, detached: true, stdio: ['ignore', out, out], windowsHide: true });
  child.on('error', () => {});
  closeSync(out);
  if (child.pid === undefined) throw new Error('the watcher did not start');
  child.unref();
  // The supervisor names itself in watcher.json: once it has, a second start refuses.
  const pause = new Int32Array(new SharedArrayBuffer(4));
  const named = () => readOwn<Watcher>(WATCHER)?.supervisor?.pid === child.pid;
  for (const end = Date.now() + START_WAIT; !named() && Date.now() < end;) Atomics.wait(pause, 0, 0, 100);
  if (!named()) throw new Error(`the watcher did not start: its supervisor ${child.pid} wrote no watcher.json within ${START_WAIT / 1000} s; see ${log}`);
  return { pid: child.pid, log, note: service.note, ...warning };
}
