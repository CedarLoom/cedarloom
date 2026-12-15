// The provider registry (docs/decisions/0009-providers-by-capability.md): the core's one lookup of a provider by its capability and
// name. Each capability's folder in providers/ owns its list of names.
import { isAbsolute } from 'node:path';
import { AGENTS } from '../providers/agent/contract.mts';
import { ISSUE_PROVIDERS } from '../providers/issues/contract.mts';
import { REPOSITORY_PROVIDERS } from '../providers/repository/contract.mts';
import { SANDBOXES } from '../providers/sandbox/contract.mts';
import { command, PROVIDERS } from '../providers/session/run.mts';

// A repository or issue provider's status: experimental, untested against a live account; guarded, the guard refuses its owner
// steps (merges, releases, token reads, removals and owner labels), without which the watcher starts no worker on it.
export type ProviderStatus = { experimental: boolean; guarded: boolean };
const STATUSES = { repository: REPOSITORY_PROVIDERS, issues: ISSUE_PROVIDERS };
export type Hosted = keyof typeof STATUSES;
export const HOSTED = Object.keys(STATUSES) as Hosted[];

const NAMES = { session: PROVIDERS, agent: AGENTS as readonly string[], sandbox: SANDBOXES, repository: Object.keys(REPOSITORY_PROVIDERS), issues: Object.keys(ISSUE_PROVIDERS) };
type Capability = keyof typeof NAMES;
// The names a capability takes.
export const names = (capability: Capability) => NAMES[capability];

// Why a config refuses a provider name of capability, null when it takes it. A session provider may also be the absolute path of a
// command of your own: its file is not checked here, as it may come and go.
export const refusal = (capability: Capability, name: unknown) =>
  typeof name === 'string' && (NAMES[capability].includes(name) || (capability === 'session' && isAbsolute(name))) ? null
    : `${capability}: must be one of ${NAMES[capability].join(', ')}${capability === 'session' ? ' or the absolute path of a session provider command' : ''}`;

// The status of a repository or issue provider by its name; throws on a name the capability does not know.
export const status = (capability: Hosted, name: string): ProviderStatus => {
  const found = Object.hasOwn(STATUSES[capability], name) ? STATUSES[capability][name] : undefined;
  if (!found) throw new Error(refusal(capability, name) ?? `${capability}: ${name} is unknown`);
  return found;
};

// Why the watcher starts no worker with these providers: one the guard does not cover, null when each is guarded.
export const unguarded = (providers: Record<Hosted, string>) => {
  const open = HOSTED.filter((c) => !status(c, providers[c]).guarded).map((c) => `the ${c} provider ${providers[c]}`);
  return open.length ? `no worker starts: the guard does not cover ${open.join(' or ')}` : null;
};

// The provider of capability by its name: a session provider's program and leading arguments. Throws on a name the capability does
// not know, and on a session provider path that is no file.
const LOOKUP = { session: command };
export const provider = (capability: keyof typeof LOOKUP, name: string) => LOOKUP[capability](name);
