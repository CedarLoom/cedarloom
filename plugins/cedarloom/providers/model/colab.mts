// The colab model server (experimental, docs/providers/colab.md): one Google Colab GPU session that serves an open model with vLLM,
// and an SSH tunnel from this machine to it, so a local OpenCode worker runs the model as colab/<Hugging Face repo id>. The VM holds
// vLLM and the model alone: no repository, git credential or token. vLLM listens on the VM's 127.0.0.1 and takes a key made for each
// session, which reaches the VM on ssh's stdin and vLLM through its environment. The tunnel runs through the Colab CLI's own signed-in
// WebSocket (colab ssh --proxy-mode) to 127.0.0.1:18000 on this machine.
// Usage: node colab.mts up [--model <Hugging Face repo id>] [--gpu <T4|L4|G4|A100|H100>]... [--context <tokens>] | down | status
//   up      starts or reuses the session on the first --gpu free (an A100, else an H100, by default), vLLM with a --context window
//           (131,072 tokens by default) and the tunnel, and prints { session, gpu, model, baseUrl, reused } once vLLM answers
//   down    ends an up still starting, closes the tunnel and stops the session
//   status  prints the server's record and whether it answers now
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { program } from '../../core/git.mts';
import { help } from '../../core/help.mts';
import { stateFolder } from '../../core/state.mts';
import { GPUS } from '../batch/colab.mts';
import { startTime } from '../../core/lock.mts';
import { running } from '../session/process.mts';

export const DEFAULT_MODEL = 'Qwen/Qwen3.8-27B-FP8';
export const PORT = 18_000;
export const SESSION = 'cedarloom-colab-model';
const REPO_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}\/[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/;
const MINUTE = 60_000;
const CONTEXT = 131_072;
const GPU = /^(?:T4|L4|G4|A100|H100)$/;
// The first start downloads 30.9 GB of weights and compiles the model: vLLM answers within READY_MS or the start fails and stops.
const READY_MS = 40 * MINUTE;
const VM_KEY = '/root/.cedarloom-vllm-key';
const VM_LOG = '/content/cedarloom-vllm.log';
const LEFT = "the account's Colab sessions changed; colab sessions lists them, and colab stop -s <name or endpoint> or colab stop --all stops one this run left";

type Live = { pid: number; started: string };
type Server = { session: string; gpu: string; model: string; tunnel?: Live };

export const folder = (env: NodeJS.ProcessEnv) => join(stateFolder(env), 'model', 'colab');
const paths = (env: NodeJS.ProcessEnv) => {
  const dir = folder(env);
  return { dir, server: join(dir, 'server.json'), key: join(dir, 'key'), identity: join(dir, 'ssh', 'id_ed25519'), colabConfig: join(dir, 'colab.json'), tunnelLog: join(dir, 'tunnel.log'), up: join(dir, 'up.json') };
};

const readServer = (env: NodeJS.ProcessEnv): Server | null => {
  try { return JSON.parse(readFileSync(paths(env).server, 'utf8')) as Server; } catch { return null; }
};
const writeServer = (env: NodeJS.ProcessEnv, server: Server) => writeFileSync(paths(env).server, JSON.stringify(server, null, 2), { mode: 0o600 });
// Replace the key file atomically with mode 600 so OpenCode's {file:...} reference never sees a missing or half-written file.
function writeKey(p: ReturnType<typeof paths>, value: string) {
  mkdirSync(p.dir, { recursive: true, mode: 0o700 });
  const tmp = `${p.key}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    writeFileSync(tmp, value, { flag: 'wx', mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, p.key);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

// The last line of a failed call's error, where a Python CLI and ssh put the message.
const failure = (e: unknown) => ((e as { code?: unknown }).code === 'ETIMEDOUT' ? 'ran past its time limit' : String((e as { stderr?: unknown }).stderr || (e as Error).message).trim().split('\n').at(-1) ?? '');
// A POSIX shell word: ssh hands ProxyCommand to the shell.
const word = (s: string) => `'${s.replaceAll("'", "'\\''")}'`;

function tools(env: NodeJS.ProcessEnv) {
  const colab = program('colab', env['PATH']), ssh = program('ssh', env['PATH']), keygen = program('ssh-keygen', env['PATH']);
  if (!colab) throw new Error('colab: the Colab CLI is not on PATH; install google-colab-cli');
  if (!ssh || !keygen) throw new Error('colab: ssh and ssh-keygen must be on PATH for the tunnel to the Colab session');
  const p = paths(env);
  const call = (file: string, args: string[], ms: number, input = '') => execFileSync(file, args, { env, input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: ms, killSignal: 'SIGKILL', maxBuffer: 1 << 24, windowsHide: true });
  const colabCall = (args: string[], ms: number, input = '') => call(colab, ['--config', p.colabConfig, ...args], ms, input);
  // Colab's ssh endpoint answers as root@colab-runtime behind the WebSocket; its host key is new each session, and the CLI's own
  // shell skips the check the same way. The identity is a key made for this server alone, never one of the user's.
  const sshArgs = (session: string, extra: string[]) => [
    '-F', '/dev/null',
    '-o', `ProxyCommand=${[colab, '--config', p.colabConfig, 'ssh', '--proxy-mode', '-s', session, '--identity', p.identity].map(word).join(' ')}`,
    '-o', 'StrictHostKeyChecking=no', '-o', 'UserKnownHostsFile=/dev/null', '-o', 'LogLevel=ERROR', '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes', '-o', 'ConnectTimeout=60',
    '-i', p.identity, ...extra, 'root@colab-runtime',
  ];
  const remote = (session: string, command: string, ms: number, input = '') => call(ssh, [...sshArgs(session, []), command], ms, input);
  return { colab, ssh, keygen, call, colabCall, sshArgs, remote };
}

// The server's models list, through the tunnel with its key: the ids it serves, or null where it does not answer 2xx.
async function served(key: string): Promise<string[] | null> {
  try {
    const answer = await fetch(`http://127.0.0.1:${PORT}/v1/models`, { headers: { authorization: `Bearer ${key}` }, redirect: 'error', signal: AbortSignal.timeout(5_000) });
    if (!answer.ok) return null;
    const body = (await answer.json()) as { data?: { id?: unknown }[] };
    return (body.data ?? []).flatMap((m) => (typeof m?.id === 'string' ? [m.id] : []));
  } catch {
    return null;
  }
}
// Whether vLLM answers through the tunnel: its /health takes no key, so the key file never goes into a request.
const healthy = async () => { try { return (await fetch(`http://127.0.0.1:${PORT}/health`, { redirect: 'error', signal: AbortSignal.timeout(5_000) })).ok; } catch { return false; } };

export async function down(env: NodeJS.ProcessEnv = process.env): Promise<{ stopped: string | null }> {
  const p = paths(env);
  // An up still starting (up.json) may yet start a session: end it, and its own catch stops what it started.
  let starting: Live | null = null;
  try { starting = JSON.parse(readFileSync(p.up, 'utf8')) as Live; } catch { /* none */ }
  if (starting && starting.pid !== process.pid && running(starting)) {
    try { process.kill(starting.pid, 'SIGTERM'); } catch { /* gone */ }
    // A colab or ssh call it is in runs to its end first, the install for up to 30 minutes: past a minute it is left to stop itself.
    for (const end = Date.now() + MINUTE; running(starting); await sleep(2_000)) {
      if (Date.now() > end) throw new Error(`colab: the start (pid ${starting.pid}) is ending its current step; it then stops session ${SESSION} itself`);
    }
  }
  const server = readServer(env);
  if (server?.tunnel && running(server.tunnel)) { try { process.kill(server.tunnel.pid, 'SIGTERM'); } catch { /* gone */ } }
  let stopError = '';
  if (server) {
    try { tools(env).colabCall(['stop', '-s', server.session], 2 * MINUTE); } catch (e) { stopError = failure(e); }
  }
  // Keep the key file in place, empty, so OpenCode's {file:...} reference stays valid while the server is down.
  writeKey(p, '');
  rmSync(join(p.dir, 'ssh'), { recursive: true, force: true });
  if (stopError) throw new Error(`colab: could not stop session ${server?.session} (${stopError}); run colab sessions and colab stop -s ${server?.session} by hand`);
  rmSync(p.server, { force: true });
  return { stopped: server?.session ?? null };
}

type Options = { gpus?: string[]; context?: number; signal?: AbortSignal };
// up.json names this process while it starts, so a down from elsewhere can end it (down); the watcher writes it first, as it spawns up.
export async function up(model: string = DEFAULT_MODEL, env: NodeJS.ProcessEnv = process.env, options: Options = {}) {
  const p = paths(env), started = startTime(process.pid);
  mkdirSync(p.dir, { recursive: true, mode: 0o700 });
  if (started) writeFileSync(p.up, JSON.stringify({ pid: process.pid, started }), { mode: 0o600 });
  try { return await start(model, env, options); } finally { rmSync(p.up, { force: true }); }
}

async function start(model: string, env: NodeJS.ProcessEnv, { gpus = GPUS, context = CONTEXT, signal }: Options) {
  // A signal's handler runs only between turns of the event loop, never in the middle of a colab or ssh call: yield, then check.
  const checkpoint = async () => { await new Promise((r) => setImmediate(r)); signal?.throwIfAborted(); };
  if (!REPO_ID.test(model)) throw new Error(`colab: ${model} is no Hugging Face repo id`);
  if (!gpus.length || !gpus.every((g) => GPU.test(g))) throw new Error('colab: --gpu takes T4, L4, G4, A100 or H100');
  if (!Number.isInteger(context) || context < 1024) throw new Error('colab: --context takes a whole number of tokens, 1024 or more');
  const p = paths(env), t = tools(env);
  const known = readServer(env);
  if (known) {
    if (known.model === model && known.tunnel && running(known.tunnel) && (await healthy())) {
      return { session: known.session, gpu: known.gpu, model, baseUrl: `http://127.0.0.1:${PORT}/v1`, reused: true };
    }
    await down(env);
  }
  rmSync(join(p.dir, 'ssh'), { recursive: true, force: true });
  mkdirSync(join(p.dir, 'ssh'), { recursive: true, mode: 0o700 });
  const key = randomBytes(32).toString('hex');
  writeKey(p, `${key}\n`);
  t.call(t.keygen, ['-q', '-t', 'ed25519', '-N', '', '-C', 'cedarloom-colab-model', '-f', p.identity], MINUTE);
  const listing = () => { try { return t.colabCall(['sessions'], 2 * MINUTE).trim(); } catch { return null; } };
  const before = listing();
  const errors: string[] = [];
  let server: Server | null = null;
  try {
    for (const gpu of gpus) {
      await checkpoint();
      try { t.colabCall(['new', '-s', SESSION, '--gpu', gpu], 10 * MINUTE); } catch (e) {
        errors.push(`${gpu}: ${failure(e)}`);
        // Start no other session while the failed one may hold a GPU.
        if (before === null || listing() !== before) throw new Error(`colab: no session started (${errors.join('; ')}), and ${before === null ? 'colab sessions was unreadable before it' : LEFT}`);
        continue;
      }
      server = { session: SESSION, gpu, model };
      writeServer(env, server);
      console.error(`colab: session ${SESSION} started on ${gpu}`);
      break;
    }
    if (!server) throw new Error(`colab: no session started (${errors.join('; ')})`);
    await checkpoint();
    t.colabCall(['install', '-s', SESSION, 'vllm>=0.19.0'], 30 * MINUTE);
    // A runtime takes one ssh connection at a time, and a new one can take minutes to answer: send the key, trying again meanwhile.
    for (let tries = 1; ; tries += 1) {
      await checkpoint();
      try { t.remote(SESSION, `umask 077 && cat > ${VM_KEY}`, 90_000, `${key}\n`); break; } catch (e) {
        if (tries === 5) throw new Error(`colab: ssh to session ${SESSION} did not answer (${failure(e)})`);
        await sleep(15_000, undefined, { signal });
      }
    }
    // vLLM starts from the kernel, detached, so no ssh connection stays open for it; the code reads the key on the VM, never holds it.
    // An fp8 KV cache fits 131,072 tokens beside the default model on a 40 GB A100, where a 16-bit one needs 8.5 GiB of the 6.3 left;
    // one agent sends a few requests at once, and the default 256 exceeds the 175 Mamba cache blocks left there for the hybrid model.
    // shortcut: the parsers fit the Qwen3 family alone; name them per model once another family serves here. A Qwen3-Coder model never
    // thinks, and the qwen3 reasoning parser would take its whole answer, tool calls included, for thinking.
    await checkpoint();
    t.colabCall(['exec', '-s', SESSION], 2 * MINUTE, [
      'import os, subprocess',
      `env = dict(os.environ, VLLM_API_KEY=open('${VM_KEY}').read().strip())`,
      `subprocess.Popen(['vllm', 'serve', '${model}', '--host', '127.0.0.1', '--port', '8000', '--max-model-len', '${context}', '--kv-cache-dtype', 'fp8', '--max-num-seqs', '16', '--enable-auto-tool-choice', '--tool-call-parser', 'qwen3_coder'${/coder/i.test(model) ? '' : ", '--reasoning-parser', 'qwen3'"}], cwd='/content', env=env, stdin=subprocess.DEVNULL, stdout=open('${VM_LOG}', 'w'), stderr=subprocess.STDOUT, start_new_session=True)`,
      '',
    ].join('\n'));
    const log = openSync(p.tunnelLog, 'a', 0o600);
    const tunnel = spawn(t.ssh, t.sshArgs(SESSION, ['-N', '-o', 'ExitOnForwardFailure=yes', '-o', 'ServerAliveInterval=30', '-L', `127.0.0.1:${PORT}:127.0.0.1:8000`]), { env, detached: true, stdio: ['ignore', 'ignore', log], windowsHide: true });
    tunnel.unref();
    const started = tunnel.pid ? startTime(tunnel.pid) : null;
    if (!tunnel.pid || !started) throw new Error('colab: the tunnel did not start');
    const live = { pid: tunnel.pid, started };
    server.tunnel = live;
    writeServer(env, server);
    for (const end = Date.now() + READY_MS; ;) {
      const ready = (await served(key))?.includes(model);
      await checkpoint();
      if (ready) break;
      if (!running(live)) throw new Error(`colab: the tunnel ended; ${p.tunnelLog} says why`);
      if (Date.now() > end) throw new Error(`colab: vLLM did not answer within ${READY_MS / MINUTE} minutes (${t.colabCall(['exec', '-s', SESSION], MINUTE, `print(open('${VM_LOG}').read()[-300:])`).trim().replace(/\s+/g, ' ')})`);
      await sleep(10_000, undefined, { signal });
    }
  } catch (e) {
    // A session left running burns units.
    await down(env).catch((d: Error) => console.error(d.message));
    throw e;
  }
  return { session: server.session, gpu: server.gpu, model, baseUrl: `http://127.0.0.1:${PORT}/v1`, reused: false };
}

export async function status(env: NodeJS.ProcessEnv = process.env) {
  const server = readServer(env);
  if (!server) return { up: false };
  const tunnel = Boolean(server.tunnel && running(server.tunnel));
  return { up: tunnel && (await healthy()), session: server.session, gpu: server.gpu, model: server.model, tunnel };
}

const SELF = fileURLToPath(import.meta.url);
const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(SELF); } catch { return false; } };
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  const [command, ...rest] = process.argv.slice(2);
  // Ctrl-C ends the colab or ssh call it reaches, and SIGINT or SIGTERM ends up's next step or wait, whose catch stops the session; the
  // process must not end before that.
  const stopping = new AbortController();
  const hold = () => stopping.abort(new Error('colab: the start was stopped'));
  process.on('SIGINT', hold).on('SIGTERM', hold);
  const usage = 'usage: node colab.mts up [--model <Hugging Face repo id>] [--gpu <T4|L4|G4|A100|H100>]... [--context <tokens>] | down | status';
  const upWith = () => {
    const { model, gpu, context } = parseArgs({ args: rest, options: { model: { type: 'string' }, gpu: { type: 'string', multiple: true }, context: { type: 'string' } } }).values;
    return up(model, process.env, { signal: stopping.signal, ...(gpu ? { gpus: gpu } : {}), ...(context === undefined ? {} : { context: Number(context) }) });
  };
  const run = command === 'up' ? upWith() : command === 'down' ? down() : command === 'status' ? status() : Promise.reject(new Error(usage));
  run.then((out) => console.log(JSON.stringify(out)), (e: Error) => { console.error(e.message); process.exitCode = 2; }).finally(() => process.off('SIGINT', hold).off('SIGTERM', hold));
}
