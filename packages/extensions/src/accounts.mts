// The accounts providers of approved extensions (docs/providers/accounts.md#extension-providers), run as a command of their own so
// packages/providers/src/accounts/extension.mts reaches them as a child process, never by import: runs one subcommand of <extension id>/<provider>
// with its one JSON argument through runExtensionProvider, which checks the answer against core's schema
// (packages/providers/src/accounts/extension.schema.json), then checks it against the input and prints it with core's reader or provider added.
// A failure prints its reason on stderr and exits 1.
// Usage: node accounts.mts <read | check | pick | wrap> <extension id>/<provider> <JSON>
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { help } from '@cedarloom/shared/help';
import { stateFolder } from '@cedarloom/shared/state';
import { parseExtensionProvider } from '@cedarloom/contracts/names';
import { escapeLines, runExtensionProvider } from './run.mts';

const USAGE = 'usage: node accounts.mts <read | check | pick | wrap> <extension id>/<provider> <JSON>';
const SUBCOMMANDS = ['read', 'check', 'pick', 'wrap'];
// A read or check ends within the 20 seconds of the whole accounts reading (packages/providers/src/accounts/run.mts); a pick or wrap, which a
// start waits for, within PICK_MS. packages/providers/src/accounts/extension.mts gives each 5 seconds more, for this process's start and the
// extension's approval check, which run before its timer.
export const READ_MS = 13_000;
export const PICK_MS = 10_000;

type Flagged = { id: string; active: boolean }[];

// The answer of name's subcommand to input (a JSON text the schema's <sub>.input holds), as core uses it.
export async function runAccounts(sub: string, name: string, input: string): Promise<Record<string, unknown>> {
  const ref = parseExtensionProvider(name);
  if (!ref) throw new Error(`${name} is no <extension id>/<provider>`);
  const res = await runExtensionProvider(join(stateFolder(process.env), 'extensions'), ref.id, ref.provider, 'accounts', [sub, input], { timeoutMs: sub === 'read' || sub === 'check' ? READ_MS : PICK_MS });
  // Only a session provider's start and continue refuse with exit 3.
  if (!('output' in res)) throw new Error(`${name} ${sub} refused`);
  const out = res.output;
  // runExtensionProvider checked input against the schema, so it parses.
  const asked = JSON.parse(input) as { agent?: string; usage?: { accounts?: Flagged } };
  if (sub === 'read') {
    if (out['agent'] !== asked.agent || (out['state'] === 'read' && (out['accounts'] as { agent: string }[]).some((a) => a.agent !== asked.agent))) throw new Error(`${name} read ${asked.agent} answered for another agent`);
    return { ...out, reader: name };
  }
  if (sub === 'check') return { provider: name, ...out };
  if (sub === 'pick') {
    const picked = out['account'] as Flagged[number] | null;
    const held = (asked.usage?.accounts ?? []).filter((a) => a.id === picked?.id);
    if (picked && !held.length) throw new Error(`${name} picked account ${picked.id}, which its reading does not hold`);
    // The flag chooses how the worker starts: an active account runs the agent directly, any other through wrap.
    if (picked && held.some((a) => a.active !== picked.active)) throw new Error(`${name} picked account ${picked.id} as ${picked.active ? 'active' : 'not active'}, which its reading holds as ${picked.active ? 'not active' : 'active'}`);
  }
  return out;
}

const SELF = fileURLToPath(import.meta.url);
const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(SELF); } catch { return false; } };
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  const [sub, name, input, ...rest] = process.argv.slice(2);
  if (!SUBCOMMANDS.includes(sub ?? '') || name === undefined || input === undefined || rest.length) {
    console.error(USAGE);
    process.exit(2);
  }
  try {
    console.log(JSON.stringify(await runAccounts(sub!, name, input)));
  } catch (e) {
    console.error(escapeLines((e as Error).message).replaceAll('\n', '; '));
    process.exit(1);
  }
}
