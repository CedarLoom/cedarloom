// The command of the agent providers (contract.mts), as providers/session/run.mts is the session providers' command. Each usage reader
// runs without a model turn and reads per account its agent, an id (never an address), each window's used percent and reset time,
// and the per-model windows the reading has. An agent whose program is missing or whose call fails reads unknown.
// Usage: node run.mts usage <claude | codex | antigravity>...   prints the readings of those agents as one JSON array.
//        node run.mts models <codex | antigravity> <program file>   prints the model names the agent lists as one JSON array, and
//        exits 1 when the list cannot be read or is empty.
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { agent, WORKERS, type AgentUsage, type WorkerAgent } from './contract.mts';

// The whole reading, run as its own process, ends within READ_MS.
const READ_MS = 20_000;
const SELF = fileURLToPath(import.meta.url);

// The reading of one agent. Never throws.
export const readAgent = (name: WorkerAgent, now = Date.now()): Promise<AgentUsage> => agent(name).readUsage(now);

// The readings of agents, each read in parallel in a process of its own so a synchronous caller waits at most READ_MS. Never throws.
export function readUsage(agents: WorkerAgent[]): AgentUsage[] {
  if (!agents.length) return [];
  try {
    const read = JSON.parse(execFileSync(process.execPath, [SELF, 'usage', ...agents], { encoding: 'utf8', cwd: homedir(), env: process.env, stdio: ['ignore', 'pipe', 'ignore'], timeout: READ_MS, killSignal: 'SIGKILL', maxBuffer: 16 << 20, windowsHide: true }));
    if (Array.isArray(read) && read.length === agents.length) return read as AgentUsage[];
  } catch { /* each agent reads unknown below */ }
  return agents.map((a) => ({ agent: a, reader: 'run.mts', state: 'unknown', why: 'the usage readers failed' }));
}

if (process.argv[1] === SELF) {
  const [command, ...rest] = process.argv.slice(2);
  if (command === 'models') {
    const [name, file] = rest;
    const list = name === 'codex' || name === 'antigravity' ? agent(name).models : undefined;
    if (!file || !list) {
      console.error('usage: node run.mts models <codex | antigravity> <program file>');
      process.exit(1);
    }
    try {
      const names = await list(file);
      if (!names.length) throw new Error(`${name}: listed no model`);
      console.log(JSON.stringify(names));
    } catch (error) {
      console.error((error as Error).message);
      process.exit(1);
    }
  } else {
    if (command !== 'usage' || !rest.length || !rest.every((a): a is WorkerAgent => (WORKERS as string[]).includes(a))) {
      console.error('usage: node run.mts usage <claude | codex | antigravity>...');
      process.exit(2);
    }
    console.log(JSON.stringify(await Promise.all(rest.map((a) => readAgent(a)))));
  }
}
