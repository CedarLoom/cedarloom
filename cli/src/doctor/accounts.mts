// Claude's cswap accounts: whether one needs a login.
import { type Check, type CheckModule, line, type Machine } from '../doctor.mts';
import { scriptIn } from '../plugin.mts';
import { started } from '../process.mts';
import { type Doc, isObject, printable } from '../values.mts';

// The cswap usage states that need a login, as the plugin's packages/config/src/account-usage.mts names them.
const LOGIN_STATES = ['relogin_required', 'no_credentials'];

async function check({ own, usageOff, resolved }: Machine): Promise<Check> {
  if (usageOff) return line('cswap', null, 'usage check off: usage.enabled is false in host.json');
  if (!own) return line('cswap', null, 'plugin is not installed');
  const claudeAccount = (await resolved())?.accounts?.['claude'];
  if (claudeAccount?.layer === 'user' && claudeAccount.provider !== 'cswap') return line('cswap', null, `accounts.claude is ${printable(String(claudeAccount.provider))}`);
  const out = await started(process.execPath, [scriptIn(own.folder, 'packages/providers/src/accounts/run.mts'), 'check', '--provider', 'claude=cswap', 'claude'], { timeout: 15_000, killSignal: 'SIGKILL' });
  let checked: Doc | undefined;
  try { checked = JSON.parse(out.stdout); } catch { /* reported below */ }
  if (!isObject(checked)) return line('cswap', false, out.status === 127 ? out.stderr : `accounts check exited with status ${out.status}`);
  if (checked['state'] === 'skipped') return line('cswap', null, printable(String(checked['text'] ?? 'skipped')));
  if (checked['state'] !== 'read' || !Array.isArray(checked['accounts'])) return line('cswap', false, printable(String(checked['text'] ?? 'cswap check failed')));
  const listed = checked['accounts'].filter(isObject);
  const relogin = listed.filter((a) => LOGIN_STATES.includes(String(a['status']))).map((a) => `account ${Number(a['id'])} needs a login (${String(a['status'])})`);
  return line('cswap', !relogin.length, relogin.length ? `cswap: ${relogin.join(', ')}` : `cswap: ${listed.length} accounts, none needs a login`);
}
export default { order: 30, run: async (machine) => [await check(machine)] } satisfies CheckModule;
