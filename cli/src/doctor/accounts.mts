// The accounts of each agent whose accounts provider is an extension's: whether one needs a login; and an installed accounts provider that
// accounts.claude, while unset, leaves unused.
import { join } from 'node:path';
import { readRegularJsonFile } from '@cedarloom/extensions/verify';
import { HOSTS, isAgent } from '@cedarloom/hosts/registry';
import { stateFolder } from '@cedarloom/shared/state';
import { type Check, type CheckModule, line, type Machine } from '../doctor.mts';
import { type Install, scriptIn } from '../plugin.mts';
import { started } from '../process.mts';
import { type Doc, isObject, printable } from '../values.mts';

// The states of an account that needs a login, as the plugin's packages/config/src/account-usage.mts names them.
const LOGIN_STATES = ['relogin_required', 'no_credentials'];

async function login(plugin: Install, agent: string, provider: string): Promise<Check> {
  const id = `accounts:${agent}`, name = `${agent} accounts by ${printable(provider)}`;
  const out = await started(process.execPath, [scriptIn(plugin.folder, 'packages/providers/src/accounts/run.mts'), 'check', '--provider', `${agent}=${provider}`, agent], { timeout: 30_000, killSignal: 'SIGKILL' });
  let checked: Doc | undefined;
  try { checked = JSON.parse(out.stdout); } catch { /* reported below */ }
  if (!isObject(checked)) return line(id, false, `${name} not checked: ${out.status === 127 ? out.stderr : `the accounts check exited with status ${out.status}`}`);
  if (checked['state'] === 'skipped') return line(id, null, `${name} not checked: ${printable(String(checked['text']))}`);
  if (checked['state'] !== 'read' || !Array.isArray(checked['accounts'])) return line(id, false, `${name} not checked: ${printable(String(checked['text']))}`);
  const listed = checked['accounts'].filter(isObject);
  const relogin = listed.filter((a) => LOGIN_STATES.includes(String(a['status']))).map((a) => `account ${printable(String(a['id']))} needs a login (${String(a['status'])})`);
  return line(id, !relogin.length, `${name}: ${relogin.join(', ') || `${listed.length} read, none needs a login`}`);
}

// The accounts providers of the installed extensions, each with its extension and whether that is approved. A store that is missing or
// cannot be read offers none.
function offered() {
  let records: unknown;
  try { records = readRegularJsonFile(join(stateFolder(), 'extensions', 'extensions.json'), 'extensions.json'); } catch { return []; }
  return Object.entries(isObject(records) ? records : {}).flatMap(([id, record]) => {
    const manifest = isObject(record) ? record['manifest'] : undefined;
    const providers = isObject(manifest) && Array.isArray(manifest['providers']) ? manifest['providers'].filter(isObject) : [];
    return providers.filter((p) => p['capability'] === 'accounts').map((p) => ({ id, provider: `${id}/${String(p['name'])}`, approved: isObject(record) && record['approved'] === true }));
  });
}

async function checks({ own, usageOff, resolved }: Machine): Promise<Check[]> {
  if (usageOff) return [line('accounts', null, 'accounts not checked: usage.enabled is false in host.json')];
  if (!own) return [line('accounts', null, 'accounts not checked: plugin is not installed')];
  const accounts = Object.entries((await resolved())?.accounts ?? {});
  // A provider another agent uses may serve that agent alone.
  const unused = accounts.some(([agent, { layer }]) => isAgent(agent) && HOSTS[agent].workerSettings && layer === 'default') ? offered().filter(({ provider }) => accounts.every(([, of]) => of.provider !== provider)) : [];
  const ways = unused.map(({ id, provider, approved }) => `to use the accounts of ${provider}: ${approved ? '' : `cedarloom ext approve ${id}, then `}cedarloom config set accounts.claude ${provider}`);
  return [
    ...await Promise.all(accounts.filter(([, { provider }]) => provider.includes('/')).map(([agent, { provider }]) => login(own, agent, provider))),
    ...(ways.length ? [{ id: 'accounts', status: 'advice', text: printable(`accounts.claude is not set, so Claude workers run on the signed-in account only; ${ways.join('; ')}`) } satisfies Check] : []),
  ];
}
export default { order: 30, run: checks } satisfies CheckModule;
