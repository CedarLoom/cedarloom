// The routes of the open models, where agents lists an agent that runs them: whether each one's key is read, its host takes the key and
// lists the models, and whether the watcher's service has the key too, which gets no variable of this shell. The installed plugin asks,
// with the keys workers.models names, as the watcher does; no line holds one.
import { type ModelRoute, MODEL_ENV, type RouteState } from '@cedarloom/contracts/model';
import { runsOpenModels } from '@cedarloom/hosts/registry';
import { escaped } from '@cedarloom/shared/child';
import { type Check, type CheckModule, line } from '../doctor.mts';
import { pluginScript, type Resolved } from '../plugin.mts';
import { started } from '../process.mts';

type States = { routes: RouteState[]; unread: Record<string, string>; environment: string[] };
const SCRIPT = 'packages/providers/src/model/run.mts';
const OWN = 'openai-compatible';
const setting = (name: string) => `cedarloom config set workers.models.${name} '{${name === OWN ? '"baseUrl":"<its address>",' : ''}"file":"<its absolute path>"}'`;

function routeCheck({ name, serves, lacks, why }: RouteState, inShell: boolean): Check {
  const id = `models:${name}`;
  if (why !== undefined) return { id, status: 'fail', text: escaped(`open models: ${name} takes no job: ${why}`) };
  // An own endpoint serves what its owner chose, so only one without any listed model misses some.
  if (!serves.length) return { id, status: 'fail', text: `open models: ${name} lists none of the models the grades name${name === OWN ? ' by their Hugging Face repo ids' : `: ${escaped(lacks.join(', '))}`}` };
  const missing = lacks.length && name !== OWN ? `it does not list ${escaped(lacks.join(', '))}, so no job runs there on ${lacks.length === 1 ? 'that model' : 'those'}` : '';
  const env: { key: string; baseUrl?: string } = MODEL_ENV[name as ModelRoute];
  const shell = inShell ? `${env.baseUrl ?? env.key} is set in this shell, and the watcher's service gets none of its variables: ${env.baseUrl ? 'name the address, and the key\'s file where it takes one' : 'save the key in a file only you can read'}, then ${setting(name)}` : '';
  const said = [missing, shell].filter(Boolean).join('; ');
  return { id, status: said ? 'warn' : 'pass', text: `open models: ${name} lists ${serves.length} of the grades' models${said ? `; ${said}` : ''}` };
}

async function checks(r: Resolved): Promise<Check[]> {
  const models = [...new Set(Object.values(r.grades?.['opencode'] ?? {}).flat().map((row) => row.model))];
  if (!models.length) return [];
  const out = await started(process.execPath, [pluginScript(SCRIPT), 'states', ...models], { timeout: 30_000, killSignal: 'SIGKILL' });
  if (out.status !== 0) return [line('models', false, escaped(`open models: the routes were not read: ${out.stderr.trim().split('\n')[0] || 'no answer'}`))];
  const { routes, unread, environment } = JSON.parse(out.stdout) as States;
  const found = [...Object.entries(unread).map(([name, why]) => line(`models:${name}`, false, escaped(`open models: ${name} has no key: ${why}`))), ...routes.map((route) => routeCheck(route, environment.includes(route.name)))];
  return found.length ? found : [{ id: 'models', status: 'warn', text: `open models: no route has a key, so OpenCode runs no graded job: save one in a file only you can read, then ${setting('openrouter')}` }];
}
export default { order: 95, async run({ resolved }) { const r = await resolved(); return r?.agents.some(runsOpenModels) ? checks(r) : []; } } satisfies CheckModule;
