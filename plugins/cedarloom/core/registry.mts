// The provider registry (docs/decisions/0009-providers-by-capability.md): the core's one lookup of a provider by its capability and
// name. Each capability's folder in providers/ owns its list of names.
import { isAbsolute } from 'node:path';
import { agent, AGENTS, type Agent } from '../providers/agent/contract.mts';
import { command, PROVIDERS } from '../providers/session/run.mts';

const NAMES = { session: PROVIDERS, agent: AGENTS as readonly string[] };
export type Capability = keyof typeof NAMES;

// Why a config refuses a provider name of capability, null when it takes it. A session provider may also be the absolute path of a
// command of your own: its file is not checked here, as it may come and go.
export const refusal = (capability: Capability, name: unknown) =>
  typeof name === 'string' && (NAMES[capability].includes(name) || (capability === 'session' && isAbsolute(name))) ? null
    : `${capability}: must be one of ${NAMES[capability].join(', ')}${capability === 'session' ? ' or the absolute path of a session provider command' : ''}`;

// The provider of capability by its name: an agent's provider, or a session provider's program and leading arguments. Throws on a
// name the capability does not know, and on a session provider path that is no file.
export function provider(capability: 'agent', name: string): ReturnType<typeof agent>;
export function provider(capability: 'session', name: string): [string, string[]];
export function provider(capability: Capability, name: string) {
  if (capability === 'session') return command(name);
  const why = refusal(capability, name);
  if (why) throw new Error(why);
  return agent(name as Agent);
}
