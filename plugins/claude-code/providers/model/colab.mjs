import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { program } from "../../core/git.mjs";
import { help } from "../../core/help.mjs";
import { stateFolder } from "../../core/state.mjs";
import { GPUS } from "../batch/colab.mjs";
import { running, startTime } from "../../core/lock.mjs";
const DEFAULT_MODEL = "Qwen/Qwen3.8-27B-FP8";
const PORT = 18e3;
const SESSION = "cedarloom-colab-model";
const REPO_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}\/[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/;
const MINUTE = 6e4;
const CONTEXT = 131072;
const GPU = /^(?:T4|L4|G4|A100|H100)$/;
const READY_MS = 40 * MINUTE;
const VM_KEY = "/root/.cedarloom-vllm-key";
const VM_LOG = "/content/cedarloom-vllm.log";
const LEFT = "the account's Colab sessions changed; colab sessions lists them, and colab stop -s <name or endpoint> or colab stop --all stops one this run left";
const folder = (env) => join(stateFolder(env), "model", "colab");
const paths = (env) => {
  const dir = folder(env);
  return { dir, server: join(dir, "server.json"), key: join(dir, "key"), identity: join(dir, "ssh", "id_ed25519"), colabConfig: join(dir, "colab.json"), tunnelLog: join(dir, "tunnel.log"), up: join(dir, "up.json") };
};
const readServer = (env) => {
  try {
    return JSON.parse(readFileSync(paths(env).server, "utf8"));
  } catch {
    return null;
  }
};
const writeServer = (env, server) => writeFileSync(paths(env).server, JSON.stringify(server, null, 2), { mode: 384 });
function writeKey(p, value) {
  mkdirSync(p.dir, { recursive: true, mode: 448 });
  const tmp = `${p.key}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    writeFileSync(tmp, value, { flag: "wx", mode: 384 });
    chmodSync(tmp, 384);
    renameSync(tmp, p.key);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}
const failure = (e) => e.code === "ETIMEDOUT" ? "ran past its time limit" : String(e.stderr || e.message).trim().split("\n").at(-1) ?? "";
const word = (s) => `'${s.replaceAll("'", "'\\''")}'`;
function tools(env) {
  const colab = program("colab", env["PATH"]), ssh = program("ssh", env["PATH"]), keygen = program("ssh-keygen", env["PATH"]);
  if (!colab) throw new Error("colab: the Colab CLI is not on PATH; install google-colab-cli");
  if (!ssh || !keygen) throw new Error("colab: ssh and ssh-keygen must be on PATH for the tunnel to the Colab session");
  const p = paths(env);
  const call = (file, args, ms, input = "") => execFileSync(file, args, { env, input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], timeout: ms, killSignal: "SIGKILL", maxBuffer: 1 << 24, windowsHide: true });
  const colabCall = (args, ms, input = "") => call(colab, ["--config", p.colabConfig, ...args], ms, input);
  const sshArgs = (session, extra) => [
    "-F",
    "/dev/null",
    "-o",
    `ProxyCommand=${[colab, "--config", p.colabConfig, "ssh", "--proxy-mode", "-s", session, "--identity", p.identity].map(word).join(" ")}`,
    "-o",
    "StrictHostKeyChecking=no",
    "-o",
    "UserKnownHostsFile=/dev/null",
    "-o",
    "LogLevel=ERROR",
    "-o",
    "BatchMode=yes",
    "-o",
    "IdentitiesOnly=yes",
    "-o",
    "ConnectTimeout=60",
    "-i",
    p.identity,
    ...extra,
    "root@colab-runtime"
  ];
  const remote = (session, command, ms, input = "") => call(ssh, [...sshArgs(session, []), command], ms, input);
  return { colab, ssh, keygen, call, colabCall, sshArgs, remote };
}
async function served(key) {
  try {
    const answer = await fetch(`http://127.0.0.1:${PORT}/v1/models`, { headers: { authorization: `Bearer ${key}` }, redirect: "error", signal: AbortSignal.timeout(5e3) });
    if (!answer.ok) return null;
    const body = await answer.json();
    return (body.data ?? []).flatMap((m) => typeof m?.id === "string" ? [m.id] : []);
  } catch {
    return null;
  }
}
const healthy = async () => {
  try {
    return (await fetch(`http://127.0.0.1:${PORT}/health`, { redirect: "error", signal: AbortSignal.timeout(5e3) })).ok;
  } catch {
    return false;
  }
};
async function down(env = process.env) {
  const p = paths(env);
  let starting = null;
  try {
    starting = JSON.parse(readFileSync(p.up, "utf8"));
  } catch {
  }
  if (starting && starting.pid !== process.pid && running(starting)) {
    try {
      process.kill(starting.pid, "SIGTERM");
    } catch {
    }
    for (const end = Date.now() + MINUTE; running(starting); await sleep(2e3)) {
      if (Date.now() > end) throw new Error(`colab: the start (pid ${starting.pid}) is ending its current step; it then stops session ${SESSION} itself`);
    }
  }
  const server = readServer(env);
  if (server?.tunnel && running(server.tunnel)) {
    try {
      process.kill(server.tunnel.pid, "SIGTERM");
    } catch {
    }
  }
  let stopError = "";
  if (server) {
    try {
      tools(env).colabCall(["stop", "-s", server.session], 2 * MINUTE);
    } catch (e) {
      stopError = failure(e);
    }
  }
  writeKey(p, "");
  rmSync(join(p.dir, "ssh"), { recursive: true, force: true });
  if (stopError) throw new Error(`colab: could not stop session ${server?.session} (${stopError}); run colab sessions and colab stop -s ${server?.session} by hand`);
  rmSync(p.server, { force: true });
  return { stopped: server?.session ?? null };
}
async function up(model = DEFAULT_MODEL, env = process.env, options = {}) {
  const p = paths(env), started = startTime(process.pid);
  mkdirSync(p.dir, { recursive: true, mode: 448 });
  if (started) writeFileSync(p.up, JSON.stringify({ pid: process.pid, started }), { mode: 384 });
  try {
    return await start(model, env, options);
  } finally {
    rmSync(p.up, { force: true });
  }
}
async function start(model, env, { gpus = GPUS, context = CONTEXT, signal }) {
  const checkpoint = async () => {
    await new Promise((r) => setImmediate(r));
    signal?.throwIfAborted();
  };
  if (!REPO_ID.test(model)) throw new Error(`colab: ${model} is no Hugging Face repo id`);
  if (!gpus.length || !gpus.every((g) => GPU.test(g))) throw new Error("colab: --gpu takes T4, L4, G4, A100 or H100");
  if (!Number.isInteger(context) || context < 1024) throw new Error("colab: --context takes a whole number of tokens, 1024 or more");
  const p = paths(env), t = tools(env);
  const known = readServer(env);
  if (known) {
    if (known.model === model && known.tunnel && running(known.tunnel) && await healthy()) {
      return { session: known.session, gpu: known.gpu, model, baseUrl: `http://127.0.0.1:${PORT}/v1`, reused: true };
    }
    await down(env);
  }
  rmSync(join(p.dir, "ssh"), { recursive: true, force: true });
  mkdirSync(join(p.dir, "ssh"), { recursive: true, mode: 448 });
  const key = randomBytes(32).toString("hex");
  writeKey(p, `${key}
`);
  t.call(t.keygen, ["-q", "-t", "ed25519", "-N", "", "-C", "cedarloom-colab-model", "-f", p.identity], MINUTE);
  const listing = () => {
    try {
      return t.colabCall(["sessions"], 2 * MINUTE).trim();
    } catch {
      return null;
    }
  };
  const before = listing();
  const errors = [];
  let server = null;
  try {
    for (const gpu of gpus) {
      await checkpoint();
      try {
        t.colabCall(["new", "-s", SESSION, "--gpu", gpu], 10 * MINUTE);
      } catch (e) {
        errors.push(`${gpu}: ${failure(e)}`);
        if (before === null || listing() !== before) throw new Error(`colab: no session started (${errors.join("; ")}), and ${before === null ? "colab sessions was unreadable before it" : LEFT}`);
        continue;
      }
      server = { session: SESSION, gpu, model };
      writeServer(env, server);
      console.error(`colab: session ${SESSION} started on ${gpu}`);
      break;
    }
    if (!server) throw new Error(`colab: no session started (${errors.join("; ")})`);
    await checkpoint();
    t.colabCall(["install", "-s", SESSION, "vllm>=0.19.0"], 30 * MINUTE);
    for (let tries = 1; ; tries += 1) {
      await checkpoint();
      try {
        t.remote(SESSION, `umask 077 && cat > ${VM_KEY}`, 9e4, `${key}
`);
        break;
      } catch (e) {
        if (tries === 5) throw new Error(`colab: ssh to session ${SESSION} did not answer (${failure(e)})`);
        await sleep(15e3, void 0, { signal });
      }
    }
    await checkpoint();
    t.colabCall(["exec", "-s", SESSION], 2 * MINUTE, [
      "import os, subprocess",
      `env = dict(os.environ, VLLM_API_KEY=open('${VM_KEY}').read().strip())`,
      `subprocess.Popen(['vllm', 'serve', '${model}', '--host', '127.0.0.1', '--port', '8000', '--max-model-len', '${context}', '--kv-cache-dtype', 'fp8', '--max-num-seqs', '16', '--enable-auto-tool-choice', '--tool-call-parser', 'qwen3_coder'${/coder/i.test(model) ? "" : ", '--reasoning-parser', 'qwen3'"}], cwd='/content', env=env, stdin=subprocess.DEVNULL, stdout=open('${VM_LOG}', 'w'), stderr=subprocess.STDOUT, start_new_session=True)`,
      ""
    ].join("\n"));
    const log = openSync(p.tunnelLog, "a", 384);
    const tunnel = spawn(t.ssh, t.sshArgs(SESSION, ["-N", "-o", "ExitOnForwardFailure=yes", "-o", "ServerAliveInterval=30", "-L", `127.0.0.1:${PORT}:127.0.0.1:8000`]), { env, detached: true, stdio: ["ignore", "ignore", log], windowsHide: true });
    tunnel.unref();
    const started = tunnel.pid ? startTime(tunnel.pid) : null;
    if (!tunnel.pid || !started) throw new Error("colab: the tunnel did not start");
    const live = { pid: tunnel.pid, started };
    server.tunnel = live;
    writeServer(env, server);
    for (const end = Date.now() + READY_MS; ; ) {
      const ready = (await served(key))?.includes(model);
      await checkpoint();
      if (ready) break;
      if (!running(live)) throw new Error(`colab: the tunnel ended; ${p.tunnelLog} says why`);
      if (Date.now() > end) throw new Error(`colab: vLLM did not answer within ${READY_MS / MINUTE} minutes (${t.colabCall(["exec", "-s", SESSION], MINUTE, `print(open('${VM_LOG}').read()[-300:])`).trim().replace(/\s+/g, " ")})`);
      await sleep(1e4, void 0, { signal });
    }
  } catch (e) {
    await down(env).catch((d) => console.error(d.message));
    throw e;
  }
  return { session: server.session, gpu: server.gpu, model, baseUrl: `http://127.0.0.1:${PORT}/v1`, reused: false };
}
async function status(env = process.env) {
  const server = readServer(env);
  if (!server) return { up: false };
  const tunnel = Boolean(server.tunnel && running(server.tunnel));
  return { up: tunnel && await healthy(), session: server.session, gpu: server.gpu, model: server.model, tunnel };
}
const SELF = fileURLToPath(import.meta.url);
const isMain = () => {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(SELF);
  } catch {
    return false;
  }
};
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  const [command, ...rest] = process.argv.slice(2);
  const stopping = new AbortController();
  const hold = () => stopping.abort(new Error("colab: the start was stopped"));
  process.on("SIGINT", hold).on("SIGTERM", hold);
  const usage = "usage: node colab.mjs up [--model <Hugging Face repo id>] [--gpu <T4|L4|G4|A100|H100>]... [--context <tokens>] | down | status";
  const upWith = () => {
    const { model, gpu, context } = parseArgs({ args: rest, options: { model: { type: "string" }, gpu: { type: "string", multiple: true }, context: { type: "string" } } }).values;
    return up(model, process.env, { signal: stopping.signal, ...gpu ? { gpus: gpu } : {}, ...context === void 0 ? {} : { context: Number(context) } });
  };
  const run = command === "up" ? upWith() : command === "down" ? down() : command === "status" ? status() : Promise.reject(new Error(usage));
  run.then((out) => console.log(JSON.stringify(out)), (e) => {
    console.error(e.message);
    process.exitCode = 2;
  }).finally(() => process.off("SIGINT", hold).off("SIGTERM", hold));
}
export {
  DEFAULT_MODEL,
  PORT,
  SESSION,
  down,
  folder,
  status,
  up
};
