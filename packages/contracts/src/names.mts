// The names a config, a flow or a trigger gives: a provider of each capability with its status and its events, a repository, a tracker's key,
// an extension and its providers, and a git URL. No provider's code loads here: packages/providers/src/registry.mts makes the providers these name.
import { ACCOUNTS_PROVIDERS } from './accounts.mts';
import { AGENTS } from '@cedarloom/hosts/registry';
import { SANDBOXES } from './sandbox.mts';
import { PROVIDERS } from './session.mts';
import { ISSUE_PROVIDERS, REPOSITORY_PROVIDERS } from './tracker.mts';
import { azureOrigin, giteaOrigin, githubOrigin, gitlabOrigin } from './origins.mts';
import type { TriggerEvent } from './trigger-events.mts';

// An id is the extension's folder name in the store: 2 to 64 chars, one case, no leading dot, no trailing hyphen, never a Windows device name.
export const ID = /^(?!(?:con|nul|aux|prn|com[1-9]|lpt[1-9])$)[a-z][a-z0-9-]{0,62}[a-z0-9]$/;
export const NAME = /^(?:[a-z][a-z0-9-]{0,62}[a-z0-9]|[a-z])$/;
// A provider declared by an approved extension: <extension id>/<provider name>, matching ID and NAME.
export const EXTENSION_PROVIDER = /^(?!(?:con|nul|aux|prn|com[1-9]|lpt[1-9])\/)[a-z][a-z0-9-]{0,62}[a-z0-9]\/(?:[a-z][a-z0-9-]{0,62}[a-z0-9]|[a-z])$/;

export function parseExtensionProvider(value: string): { id: string; provider: string } | null {
  const slash = value.indexOf('/');
  if (slash <= 0 || value.indexOf('/', slash + 1) !== -1) return null;
  const id = value.slice(0, slash);
  const provider = value.slice(slash + 1);
  return ID.test(id) && NAME.test(provider) ? { id, provider } : null;
}

export const isExtensionProvider = (value: unknown): value is string => typeof value === 'string' && parseExtensionProvider(value) !== null;

const UNSAFE_URL = /[\s\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const SCP_URL = /^[A-Za-z0-9._][A-Za-z0-9._-]*@[A-Za-z0-9][A-Za-z0-9.-]*:[^\s]+$/;

export type Scheme = 'https' | 'ssh' | 'file';

// Validates a git remote URL and returns its protocol scheme, or null. An https or ssh URL may go over either transport (ext.mts
// transports), after the user's url.<base>.insteadOf rewrites: each must hold for ssh's reading of its authority too.
export function parseUrl(raw: string): { url: string; scheme: Scheme } | null {
  if (!raw || raw.includes('\\') || UNSAFE_URL.test(raw)) return null;
  if (/^(?:https|ssh|file):\/\//.test(raw)) {
    let parsed: URL;
    try { parsed = new URL(raw); } catch { return null; }
    if (parsed.protocol === 'https:') {
      // A rewrite to ssh hands git's ssh the text up to the first / undecoded, so ? and # would move the host past the one checked
      // here, and % would differ from it.
      if (raw.includes('?') || raw.includes('#') || (raw.slice('https://'.length).split('/')[0] ?? '').includes('%')) return null;
      if (!parsed.hostname || parsed.hostname.startsWith('-') || parsed.username || parsed.password) return null;
      return { url: raw, scheme: 'https' };
    }
    if (parsed.protocol === 'ssh:') {
      // Git scans for / (not ? or #) to end ssh:// authority, so reject ? and # to prevent authority differential bypasses.
      if (raw.includes('?') || raw.includes('#') || parsed.search || parsed.hash || parsed.pathname.length <= 1) return null;
      if (!parsed.hostname || parsed.hostname.startsWith('-') || parsed.hostname.includes('%') || parsed.password || parsed.username.startsWith('-') || parsed.username.includes('%')) return null;
      return { url: raw, scheme: 'ssh' };
    }
    if (parsed.protocol === 'file:') {
      if ((parsed.hostname !== '' && parsed.hostname !== 'localhost') || parsed.username || parsed.password || parsed.pathname.length <= 1) return null;
      return { url: raw, scheme: 'file' };
    }
    return null;
  }
  if (SCP_URL.test(raw) && !raw.includes('::')) return { url: raw, scheme: 'ssh' };
  return null;
}

// One text for each spelling of a git URL's repository: without a slash or .git at its end, scheme and host in lower case, and GitHub's HTTPS and SSH URLs as one.
export function sourceKey(url: string): string {
  let end = url.length;
  // No regular expression: /\/+$/ takes quadratic time on many slashes.
  while (url[end - 1] === '/') end--;
  const s = url.slice(0, end).replace(/\.git$/, '');
  const github = /^(?:https:\/\/|ssh:\/\/git@|git@)github\.com[/:]([^/]+\/[^/]+)$/i.exec(s);
  if (github) return `github:${github[1]!.toLowerCase()}`;
  return s.replace(/^(?:[a-z]+:\/\/[^/]*|[^/:@]+@[^/:]+:)/i, (host) => host.toLowerCase());
}

// A repository or issue provider's status: experimental, without a check that supported asks for (site/docs/experimental.mdx); guarded, the guard refuses its owner
// steps (merges, releases, token reads, removals and owner labels), without which the watcher starts no worker on it.
export type ProviderStatus = { experimental: boolean; guarded: boolean };
// The variables of a repository or issue provider's CLI (docs/providers/sandbox.md#inside-the-sandbox): token, the one a sandboxed
// worker's token for it goes into, for the host its host variable names (undefined: its default host); host, that variable, which
// the watcher's service carries and a sandboxed worker keeps; extra, additional non-secret variables (such as GITLAB_SUBFOLDER and
// JIRA_EMAIL) carried and kept alongside host; config, the ones that point the CLI at its login, which the service
// carries and a sandboxed worker never gets; repo, the ones that point it at another repository than the one named, which the
// watcher's children never get. None holds a secret.
export type ProviderEnv = { token: (host: string | undefined) => string; host: string; extra?: string[]; config: string[]; repo: string[] };
// How a provider supports a row of the provider matrix (docs/providers/matrix.md) it does not support natively, or natively with a limit
// (native, note: which): emulated, by other
// means of its host (note: how); host, its host lacks it (note: why); unbuilt, its host has it and the provider does not use it yet;
// none, the row does not apply to it. source: the host's documentation that shows it.
export type Support = { level: 'native' | 'emulated' | 'host' | 'unbuilt' | 'none'; note: string; source?: string };
// A repository or issue provider as its capability's folder lists it, with the trigger events of the catalog (packages/contracts/src/trigger-events.mts)
// it reports, and each matrix row (an operation, an event it leaves out or a feature) it does not support natively.
export type HostedProvider<Row extends string = string> = ProviderStatus & { env: ProviderEnv; supportedEvents: readonly TriggerEvent[]; support: Partial<Record<Row, Support>> };
const STATUSES = { repository: REPOSITORY_PROVIDERS, issues: ISSUE_PROVIDERS };
export type Hosted = keyof typeof STATUSES;
export const HOSTED = Object.keys(STATUSES) as Hosted[];

const NAMES = { session: PROVIDERS, agent: AGENTS as readonly string[], accounts: ACCOUNTS_PROVIDERS as readonly string[], sandbox: SANDBOXES, repository: Object.keys(REPOSITORY_PROVIDERS), issues: Object.keys(ISSUE_PROVIDERS) };
type Capability = keyof typeof NAMES;
// The names a capability takes.
export const names = (capability: Capability) => NAMES[capability];

// Why a config refuses a provider name of capability, null when it takes it. A session provider may also name <extension id>/<provider>,
// a provider declared by an approved extension; the extension store is verified where the provider runs.
export const refusal = (capability: Capability, name: unknown) =>
  typeof name === 'string' && (NAMES[capability].includes(name) || (capability === 'session' && isExtensionProvider(name))) ? null
    : `${capability}: must be one of ${NAMES[capability].join(', ')}${capability === 'session' ? ' or <extension id>/<provider>' : ''}`;

// The status of a repository or issue provider by its name; throws on a name the capability does not know.
export const status = (capability: Hosted, name: string): ProviderStatus => {
  const found = Object.hasOwn(STATUSES[capability], name) ? STATUSES[capability][name] : undefined;
  if (!found) throw new Error(refusal(capability, name) ?? `${capability}: ${name} is unknown`);
  return found;
};

// Whether the provider of capability by its name reports event: false for a name or event it does not know or declare.
export const supportsEvent = (capability: Hosted, name: string, event: string) =>
  Object.hasOwn(STATUSES[capability], name) && (STATUSES[capability][name]!.supportedEvents as readonly string[]).includes(event);

// Each repository provider's rule for the repository an origin URL names on its host. GitHub goes last, because its rule for ssh aliases
// without a dot would otherwise claim another host's remote.
export const ORIGINS: Record<string, (url: string) => string | undefined> = {
  gitlab: gitlabOrigin, gitea: (url) => giteaOrigin(url, 'gitea'), forgejo: (url) => giteaOrigin(url, 'forgejo'), azure: azureOrigin, github: githubOrigin,
};
// The repository an origin URL names on any of their hosts, and the first provider whose host it is.
export function originOf(url: string): { provider: string; repo: string } | undefined {
  for (const [provider, rule] of Object.entries(ORIGINS)) { const repo = rule(url); if (repo) return { provider, repo }; }
  return undefined;
}
export const originRepository = (url: string): string | undefined => originOf(url)?.repo;
// A repository name as owner/repo, org/project/repo for Azure DevOps Services or a GitLab project below up to 20 groups: letters, digits, _, - and . per segment,
// no . or .. in any segment, no leading - or . on the first segment, and no trailing .git.
export const REPO_NAME = /^(?!.*\.[Gg][Ii][Tt](?:#|$))[A-Za-z0-9_][A-Za-z0-9._-]*(?:\/(?!\.\.?(?:[/#]|$))[A-Za-z0-9._-]+){1,20}$/;
// A key of an outside tracker in providers.issueMap: a team or project key, as Linear's ENG or Jira's PROJ, or a tracker path as a repository.
export const TRACKER_KEY = new RegExp(`^(?:[A-Za-z0-9][A-Za-z0-9_-]{0,99}|${REPO_NAME.source.slice(1, -1)})$`);

export type Visibility = 'public' | 'internal' | 'private';
// A host's own word for a repository's visibility; a word the contract does not know is neither public nor private.
export const visibilityOf = (word: unknown): Visibility => (word === 'public' || word === 'private' ? word : 'internal');
// A repository provider's defaultBranch throws this for a repository its host does not find; openPullRequests gives null for it.
export const REPOSITORY_GONE = 'repository not found on the host';
