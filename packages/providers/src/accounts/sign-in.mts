// The sign-in to an agent's own system account (docs/cli/sign-in.md): what each agent's command says of it, and a run of that command for
// the owner without a terminal, on the facts of its host (signIn in packages/hosts/src/host.mts). A run speaks the lines of a long-running
// extension action (docs/cli/ext.md): progress and ask lines out, a reply in as one line of JSON, the output last. The code goes to the
// command's standard input alone. What the command prints may hold a code or a token, so nothing of it is shown but the link, no error either.
// Usage: node sign-in.mts <agent> --confirm [--json]
import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { createInterface } from 'node:readline';
import { setTimeout as after } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { type AgentUsage } from '@cedarloom/hosts/agent/contract';
import { type Agent, HOSTS, isAgent } from '@cedarloom/hosts/registry';
import { report } from '@cedarloom/shared/failure';
import { program } from '@cedarloom/shared/git';
import { help } from '@cedarloom/shared/help';
import { runGroup } from '@cedarloom/shared/process-group';

const USAGE = 'usage: node sign-in.mts <agent> --confirm [--json]: --confirm is the owner\'s confirmation';
const STATE_MS = 10_000;
// A command prints its link within seconds; a sign-in page waits about ten minutes; a code is checked within seconds.
const LIMITS = { link: 60_000, signIn: 840_000, code: 60_000 };
const MAX_OUTPUT = 1024 * 1024;
// One line without spaces or control characters, which would end it early.
const CODE = /^[^\s\p{Cc}]{1,512}$/u;
const ENDED = Symbol('ended'), LATE = Symbol('late');

// command: what a person runs in a terminal; app: whether CedarLoom can run it for them.
export type SignIn = { state: 'signed-in' | 'signed-out' | 'not-installed' | 'unread'; why?: string; command: string; app: boolean };
type Line = { progress: string } | { ask: string } | { output: { done: string } };

const commandOf = (agent: Agent) => [HOSTS[agent].program, ...HOSTS[agent].signIn.args].join(' ');

// Whether the agent's own command says it is signed in; null where it has no such command or says neither. It gets the whole environment, as
// the workers do, so it reads the sign-in they use, and runs in the home folder, so no project's settings apply.
async function told(agent: Agent, file: string): Promise<'signed-in' | 'signed-out' | null> {
  const { state } = HOSTS[agent].signIn;
  if (!state) return null;
  const output = await new Promise<string>((done) => {
    execFile(file, state.args, { encoding: 'utf8', cwd: homedir(), env: process.env, timeout: STATE_MS, killSignal: 'SIGKILL', windowsHide: true }, (_error, stdout, stderr) => done(`${stdout}\n${stderr}`));
  });
  return state.signedOut.test(output) ? 'signed-out' : state.signedIn.test(output) ? 'signed-in' : null;
}

// The sign-in of the agent of a signed-in reading: as its own command says, else signed in where its usage was read. Never throws.
export async function signInOf(reading: AgentUsage): Promise<SignIn> {
  const { agent } = reading, { name, program: cli, signIn } = HOSTS[agent];
  const how = { command: commandOf(agent), app: signIn.app !== null };
  const file = program(cli);
  if (!file) return { state: 'not-installed', ...how };
  const state = await told(agent, file);
  if (state) return { state, ...how };
  if (signIn.state) return { state: 'unread', why: `${[cli, ...signIn.state.args].join(' ')} did not say`, ...how };
  if (reading.state === 'unknown') return { state: 'unread', why: reading.why, ...how };
  // An API key is read from no command, so its account says nothing of a sign-in.
  return reading.accounts.some((a) => a.kind !== 'api-key') ? { state: 'signed-in', ...how } : { state: 'unread', why: `${name} has no command that tells`, ...how };
}

// The first link to a sign-in page of the hosts pages on a complete line of output, or null.
function linkIn(output: string, pages: string[]): string | null {
  for (const [match] of output.slice(0, output.lastIndexOf('\n') + 1).matchAll(/https:\/\/[^\s\p{Cc}]+/gu)) {
    const url = URL.canParse(match) ? new URL(match) : null;
    if (url && pages.includes(url.host) && url.pathname.endsWith('/oauth/authorize')) return url.href;
  }
  return null;
}

// The code of a reply line, or null; a parse error would repeat the line.
function codeOf(line: string): string | null {
  let value: unknown;
  try { value = JSON.parse(line); } catch { return null; }
  return typeof value === 'string' && CODE.test(value.trim()) ? value.trim() : null;
}

// Runs the agent's sign-in command in a process group of its own, which ends with this process: says its link, passes the code on where it
// takes one, and says once it is signed in. replies ending stops a sign-in that waits, as when the app that started it is gone.
async function signIn(agent: Agent, say: (line: Line) => void, replies: AsyncIterator<string>): Promise<void> {
  const { name, program: cli, signIn: { args, app } } = HOSTS[agent], command = commandOf(agent);
  if (!app) throw new Error(`CedarLoom cannot sign in to ${name}: run ${command} in a terminal`);
  const file = program(cli);
  if (!file) throw new Error(`${cli} is not on PATH`);
  const { child, kill, ended } = runGroup(file, args, { timeoutMs: LIMITS.signIn, cwd: homedir(), env: process.env, stdio: 'pipe' });
  process.once('exit', kill);
  const linked = new Promise<string>((found) => {
    for (const stream of [child.stdout!, child.stderr!]) {
      let output = '';
      stream.setEncoding('utf8').on('data', (chunk: string) => {
        output = (output + chunk).slice(-MAX_OUTPUT);
        const link = linkIn(output, app.pages);
        if (link) found(link);
      });
    }
  });
  // A write after an early exit fails; the exit says why.
  child.stdin!.on('error', () => {});
  const exit = ended.then(() => ENDED);
  const late = (ms: number) => after(ms, LATE, { ref: false });
  try {
    const link = await Promise.race([linked, exit, late(LIMITS.link)]);
    if (link === LATE) throw new Error(`${command} printed no sign-in link within ${LIMITS.link / 1000} seconds: run it in a terminal`);
    if (typeof link === 'string') {
      say({ progress: `Open this link in a browser on this machine and sign in: ${link}` });
      if (app.code) {
        say({ ask: 'Enter the code if the sign-in page shows one.' });
        const reply = await Promise.race([replies.next(), exit]);
        // It ends without a code where the browser hands the sign-in back by itself.
        if (typeof reply !== 'symbol') {
          const code = reply.done ? null : codeOf(reply.value);
          if (code === null) throw new Error('no sign-in code came: one line of JSON, a string without spaces');
          child.stdin!.write(`${code}\n`);
          if (await Promise.race([exit, late(LIMITS.code)]) === LATE) throw new Error(`${command} did not take the code: sign in again for a new one`);
        }
      } else {
        const gone = (async () => { while (!(await replies.next()).done); })();
        if (await Promise.race([exit, gone]) !== ENDED) throw new Error('the sign-in was stopped, as its standard input ended');
      }
    }
    const end = await ended;
    if (end.timedOut) throw new Error(`the sign-in was not done within ${LIMITS.signIn / 60_000} minutes`);
    if (end.code !== 0) throw new Error(`${command} ended with ${end.error ? 'an error as it started' : end.signal ?? `exit status ${end.code}`}: run it in a terminal to see why`);
    if (await told(agent, file) === 'signed-out') throw new Error(`${command} ended, but ${name} is still signed out`);
    say({ output: { done: `${name} is signed in.` } });
  } finally { kill(); }
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  // A stop of this script ends the command's process group too: exit runs kill.
  for (const [signal, code] of [['SIGHUP', 129], ['SIGINT', 130], ['SIGTERM', 143]] as const) process.on(signal, () => process.exit(code));
  let agent: string | undefined, confirmed = false;
  try {
    const { values, positionals } = parseArgs({ allowPositionals: true, options: { confirm: { type: 'boolean' }, json: { type: 'boolean' } } });
    if (positionals.length === 1) [agent] = positionals;
    confirmed = values.confirm === true;
  } catch { /* refused below */ }
  if (!isAgent(agent) || !confirmed) {
    report(new Error(USAGE), true);
    console.error(USAGE);
    process.exit(2);
  }
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  try {
    await signIn(agent, (line) => console.log(JSON.stringify(line)), lines[Symbol.asyncIterator]());
  } catch (e) {
    console.error((e as Error).message);
    process.exitCode = 1;
  } finally { lines.close(); }
}
