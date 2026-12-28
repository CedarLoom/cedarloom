// A plain job's own process (plain.mts run), which start launches: runs the worker's CLI in its sandbox, resumes it once, renews its
// token and ends the processes it left.
import { spawn, spawnSync } from 'node:child_process';
import { closeSync, existsSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { devNull } from 'node:os';
import { dirname, join } from 'node:path';
import type { AccountProviderName } from '@cedarloom/contracts/accounts';
import type { SandboxJob, SandboxProvider, Tokens } from '@cedarloom/contracts/sandbox';
import { agent } from '@cedarloom/hosts/agent/contract';
import { HOSTS, type Worker } from '@cedarloom/hosts/registry';
import { othersInGroup, signalGroup } from '@cedarloom/shared/process-group';
import { startProxy } from '../sandbox/proxy.mts';
import { sandbox } from '../sandbox/registry.mts';
import { removeAppToken, writeAppToken } from '../sandbox/srt.mts';
import { jobContainers, stopContainers } from './containers.mts';
import { renewal, scrubbed, tokensOf, type App } from './credentials.mts';
import { telemetryArgs, telemetryVars } from './otel.mts';
import { repinEnv } from './pinned-env.mts';
import { inBox } from './settings.mts';
import { deniedReads, GRACE } from './status.mts';
import { endLeftovers, NUDGE, withoutClaudeConfigDir, wrapped, type WorkerAccount } from './worker.mts';
import { BRIEF, PROMPT, RESULT } from './worker-files.mts';

const RESUME = `Your turn ended while a subagent you started still ran, and the headless session stopped it. Run it again in the foreground, wait for it in this turn, and go on with ${BRIEF}.`;

// The time a process the sandboxed CLI left behind may still write its stderr after the CLI ended.
const STDERR_GRACE_MS = 2_000;
// The time processes the CLI left in the job's group get after its end with the result file (endLingering): 60 seconds, or
// CEDARLOOM_LINGER_MS when it is a positive number of milliseconds, which the tests set to stay fast.
const LINGER_MS = Number(process.env['CEDARLOOM_LINGER_MS']) > 0 ? Number(process.env['CEDARLOOM_LINGER_MS']) : 60_000;

// The job's process, in the worktree: runs the worker's CLI, a Claude Code worker with the job's settings.json, and once more on its
// session (the one nudge), where its agent has resume, when it ended its turn without the result file, since a headless session ends
// with its turn: with RESUME after a turn that ended with a running subagent, else with NUDGE. The CLI writes to this process's stdout
// and stderr; each end of the CLI adds a line to stderr, the job's worker.log, with its exit code or signal. No resume follows an end
// by a signal, one at the agent's usage limit, one whose file reads the agent denied, or a signal to this process (a stop, whose CLI
// may exit with a code). Each run of the CLI goes through the sandbox's wrap for the sandbox job (boxJob); a wrap that throws starts
// nothing. A sandbox other than none gets its tokens on this process's stdin, which launch writes and closes and run reads first, with
// a GitHub App's renewal input (App) where the github token came from one; its CLI's stderr reaches worker.log without them.
export async function run(output: string, cli: string, json: string, name: string, boxJob: string, accountArg = '', providerArg = '') {
  const box = sandbox(name), given = JSON.parse(boxJob) as SandboxJob;
  const worker = inBox(JSON.parse(json) as Worker, box);
  const account: WorkerAccount | undefined = accountArg ? { id: accountArg, provider: providerArg as AccountProviderName } : undefined;
  let tokens: Tokens | undefined, app: App | undefined;
  if (box.name !== 'none') {
    ({ tokens, app } = tokensOf(readFileSync(0, 'utf8'), worker));
    closeSync(0);
    // Fd 0 stays taken: with it free, a later child's pipe would get it, which libuv aborts on at its close (Linux).
    openSync(devNull, 'r');
  }
  // A proxied job's open network: the proxy lives in this process, through the resume, and closes once the runs end. A runner that
  // dies takes it along. A container sandbox's container stops once the runs end.
  const proxy = box.proxied?.(given) ? await startProxy() : null;
  const job = proxy ? { ...given, port: proxy.port } : given;
  try { await runs(output, cli, worker, box, job, tokens, app, account); } finally {
    proxy?.close();
    if (box.engine) for (const line of stopContainers(jobContainers([job.worktree], [box.engine])).kept) console.error(`${new Date().toISOString()} ${line}`);
  }
}

async function runs(output: string, cli: string, worker: Worker, box: SandboxProvider, job: SandboxJob, tokens: Tokens | undefined, app: App | undefined, account?: WorkerAccount) {
  const { args, limitOf, resume, turns } = agent(worker.agent), { workerSettings } = HOSTS[worker.agent];
  const hidden = tokens ? [tokens.agent.value, ...Object.values(tokens.providers)] : [];
  // An App's token is in the job's token file while the runs go on, renewed (renewal), and leaves the job folder with them.
  if (app && tokens) writeAppToken(job.dir, tokens.providers['github'] ?? '');
  const stopRenewal = app && tokens ? renewal(app, job.dir, tokens, hidden) : () => {};
  // A signal to the job's process group (stop, or a kill of the group) reaches the CLI too: this process outlives it to log its end.
  // It stops the renewal at once, so no mint writes the token file while the group ends.
  let signalled = false;
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(signal, () => { signalled = true; stopRenewal(); });
  type Ended = { error?: Error; signal: NodeJS.Signals | null; status: number | null };
  // With tokens, the CLI's stderr goes on to worker.log as it comes, each token replaced. The last characters, one fewer than the
  // longest token, wait for the next chunk, so a token split between two chunks is replaced too. The run ends with the CLI: a process
  // it left that still holds its stderr gets STDERR_GRACE_MS more, then the pipe closes and the tail goes to the log.
  const streamed = (c: { file: string; args: string[]; env: NodeJS.ProcessEnv }) => new Promise<Ended>((done) => {
    const child = spawn(c.file, c.args, { cwd: job.worktree, stdio: ['ignore', 'inherit', 'pipe'], env: c.env, windowsHide: true });
    let tail = '', ended = false, flushed = false;
    const finish = (r: Ended) => { if (!flushed) { flushed = true; process.stderr.write(scrubbed(tail, hidden), 'latin1'); done(r); } };
    const end = (r: Ended) => {
      if (ended) return;
      ended = true;
      if (child.stderr.closed) return finish(r);
      const timer = setTimeout(() => { child.stderr.destroy(); finish(r); }, STDERR_GRACE_MS);
      child.stderr.once('close', () => { clearTimeout(timer); finish(r); });
    };
    child.stderr.on('data', (chunk: Buffer) => {
      // hidden grows with each renewed token.
      const keep = Math.max(...hidden.map((token) => token.length)) - 1;
      const text = scrubbed(tail + chunk.toString('latin1'), hidden);
      process.stderr.write(text.slice(0, Math.max(0, text.length - keep)), 'latin1');
      tail = text.slice(Math.max(0, text.length - keep));
    });
    child.on('error', (error) => end({ error, signal: null, status: null }));
    child.on('exit', (status, signal) => end({ signal, status }));
  });
  const spawned = async (argv: string[]): Promise<Ended> => {
    try {
      const base = account ? { ...wrapped(account, argv), env: withoutClaudeConfigDir(process.env) } : { file: cli, args: argv, env: { ...process.env, ...(box.name === 'none' ? telemetryVars(worker.agent, process.env) : {}) } };
      const c = box.wrap(base, job, tokens);
      // Again at each run: srt builds the worker's environment anew, and the project files may have changed before a resume. A
      // container's runner pins its own (container.mts).
      if (workerSettings && !box.engine) repinEnv(join(job.dir, 'settings.json'), job.worktree, c.env, { user: box.name === 'none' && !account, elsewhere: account !== undefined, srt: box.name === 'srt' });
      return tokens ? await streamed(c) : spawnSync(c.file, c.args, { cwd: job.worktree, stdio: 'inherit', env: c.env, windowsHide: true });
    } catch (e) { return { error: e as Error, signal: null, status: null }; }
  };
  const once = async (argv: string[]) => {
    const r = await spawned(argv);
    console.error(scrubbed(`${new Date().toISOString()} worker ended: ${r.error ? `not started: ${r.error.message}` : r.signal ? `signal ${r.signal}` : `exit code ${r.status}`}`, hidden));
    // What the CLI left in its sandbox ends with it. Where it may not have, status reports no end until it did (endLeft).
    try { box.end?.(job.dir); } catch (e) { console.error(scrubbed(`${new Date().toISOString()} ${(e as Error).message}`, hidden)); }
    return r;
  };
  // Under sandbox none, pass each plugin folder the start checked (launch)
  // via --plugin-dir after --settings; under srt, srt.wrap already prepends them.
  const extra = [
    '--settings', join(dirname(output), 'settings.json'),
    ...(workerSettings && box.name === 'none' ? job.plugins.flatMap((d) => ['--plugin-dir', d]) : []),
  ];
  const before = box.name === 'none' ? telemetryArgs(worker.agent) : [];
  // A signal that arrived while spawnSync blocked runs its handler only once the event loop turns.
  const turn = () => new Promise((done) => setImmediate(done));
  try {
    const first = await once([...before, ...args(worker, 'print', PROMPT, extra)]);
    await turn();
    if (turns && resume && !signalled && first.signal === null && !existsSync(join(job.worktree, RESULT))) {
      const text = readFileSync(output, 'utf8');
      const last = turns(text).at(-1);
      // The watcher may have switched the Claude account since the first run.
      if (last?.session && !limitOf(text, Date.now()) && !deniedReads(text)) {
        await once([...before, ...resume(worker, last.session, last.stopped ? RESUME : NUDGE, extra)]);
        await turn();
      }
    }
  } finally {
    stopRenewal();
    if (app) removeAppToken(job.dir);
  }
  // A stop ends what is left itself, once the group had its time.
  if (signalled) return;
  // One that may still run is status's to end, which reports no end until it did (endLeft).
  const left = () => { if (!box.engine) try { endLeftovers(dirname(output), 'worker.log'); } catch (e) { console.error(`${new Date().toISOString()} ${(e as Error).message}`); } };
  if (existsSync(join(job.worktree, RESULT))) await endLingering(dirname(output), hidden, left);
  left();
}

// A process the CLI left in the job's process group, such as an MCP or dev server, would keep the group alive after the worker's
// result: LINGER_MS after the CLI's end, SIGTERM to the group, and SIGKILL 10 seconds later to what remains, this process with it,
// as stop does. A group that empties earlier ends the wait. It first writes GRACE in the job folder (dir), so status reads the result
// while this process only waits. left ends what left the group, before a SIGKILL ends this process too. Each signal, and a group it
// cannot read, adds a line to worker.log.
async function endLingering(dir: string, hidden: string[], left: () => void) {
  const pgid = process.pid;
  const log = (text: string) => console.error(scrubbed(`${new Date().toISOString()} processes left after the result: ${text}`, hidden));
  writeFileSync(join(dir, GRACE), '');
  const wait = async (ms: number) => {
    for (const until = Date.now() + ms; othersInGroup(pgid) && Date.now() < until;) await new Promise((done) => setTimeout(done, 500));
    return othersInGroup(pgid);
  };
  const signal = (name: NodeJS.Signals) => {
    log(`${name} to the group`);
    signalGroup(pgid, name);
  };
  try {
    if (!(await wait(LINGER_MS))) return;
    signal('SIGTERM');
    if (await wait(10_000)) { left(); signal('SIGKILL'); }
  } catch (e) { log(`group not read, left running: ${(e as Error).message}`); }
}
