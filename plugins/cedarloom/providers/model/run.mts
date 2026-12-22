// The command of the model providers (registry.mts): finds the route each open model runs on now.
// Usage: node run.mts routes <Hugging Face repo id>...   prints a JSON object of each model's OpenCode model, null where no route
//        is configured, serves it and answers.
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import type { Env } from './contract.mts';
import { routes } from './registry.mts';

// The whole search, run as its own process, ends within ROUTES_MS: the routes answer in parallel within 5 s.
const ROUTES_MS = 10_000;
const SELF = fileURLToPath(import.meta.url);

// routes() for a synchronous caller, in a process of its own. Never throws: a failed search leaves every model without a route.
export function openRoutes(models: string[], env: Env = process.env): Record<string, string | null> {
  if (!models.length) return {};
  try {
    const found = JSON.parse(execFileSync(process.execPath, [SELF, 'routes', ...models], { encoding: 'utf8', cwd: homedir(), env, stdio: ['ignore', 'pipe', 'ignore'], timeout: ROUTES_MS, killSignal: 'SIGKILL', windowsHide: true })) as Record<string, string | null>;
    return Object.fromEntries(models.map((m) => [m, typeof found[m] === 'string' ? found[m] : null]));
  } catch {
    return Object.fromEntries(models.map((m) => [m, null]));
  }
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(SELF); } catch { return false; } };

if (isMain()) {
  const [command, ...models] = process.argv.slice(2);
  if (command !== 'routes' || !models.length) {
    console.error('usage: node run.mts routes <Hugging Face repo id>...');
    process.exit(1);
  }
  console.log(JSON.stringify(await routes(models, process.env)));
}
