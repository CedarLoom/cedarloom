// Session: where and how a worker's session runs, its sandbox and its credentials, and the agent whose plugin install the command runs.
import { EXTENSION_PROVIDER, HOSTED, names, refusal } from '@cedarloom/contracts/names';
import { HOST_NAME } from '@cedarloom/contracts/origins';
import { MODEL_ENV, type ModelRoute, type ModelSource } from '@cedarloom/contracts/model';
import { CONTAINER_SANDBOXES, NETWORK, RUNTIME, SANDBOXES } from '@cedarloom/contracts/sandbox';
import { type GithubApp, PROVIDERS, type Secret } from '@cedarloom/contracts/session';
import { WORKER_MODES } from '@cedarloom/hosts/claude';
import { DEFAULT_AGENT } from '@cedarloom/hosts/registry';
import { entriesIn, sessionOf } from '@cedarloom/shared/order';
import { ABSOLUTE, bool, type Effect, entries, fields, isStrings, type Layers, named, pattern, ruled, type Schema, shown, strings } from './values.mts';
import { isObject } from '@cedarloom/shared/is-object';

// The agents whose plugin install the cedarloom command runs (pluginAgent), claude by default.
const PLUGIN_AGENTS = ['claude', 'codex', 'antigravity', 'copilot'];
// The credentials a sandboxed worker gets (packages/providers/src/session/credentials.mts), each named by a file or a command, never given as the secret:
// these, and workers.tokens, the token of each repository and issue provider by its name (TOKEN_PROVIDERS). workers.models names the key of
// each open-model route the same way, for the watcher's route check and its OpenCode workers.
export const SECRETS = ['signingKey', 'claudeToken', 'codexToken', 'antigravityToken'] as const;
const TOKEN_PROVIDERS = [...new Set(HOSTED.flatMap((c) => names(c)))];
type AppSource = { app: GithubApp };
export type TokenSource = Secret | AppSource;
const APP_CLIENT = /^Iv[0-9A-Za-z.]{2,64}$/;
export const SECRET_RULE = 'must be { "file": "<absolute path>" } or { "command": ["<absolute program>", "<arg>", ...] }, which name the secret and never hold it';
// Whether v fits secretSchema: a file or a command that prints the secret, each by its absolute path.
export const isSecret = (v: unknown): v is Secret => isObject(v) && Object.keys(v).length === 1
  && (typeof v['file'] === 'string' ? ABSOLUTE.test(v['file']) : isStrings(v['command']) && ABSOLUTE.test((v['command'] as string[])[0] ?? ''));
const GITHUB_TOKEN_RULE = `${SECRET_RULE}, or { "app": { "client": "<GitHub App client ID>", "key": <file or command>, "approve": <true or false, optional> } }`;

// An own endpoint's address: http or https with no user, query or fragment, any of which could hold a secret; with a key, http on this machine alone.
const AT = "(?:\\/[A-Za-z0-9._~!$&'()*+,;=:@%\\/-]*)?$", HOST = '[A-Za-z0-9._:\\[\\]-]+';
const ADDRESS = new RegExp(`^https?:\\/\\/${HOST}${AT}`);
const KEYED_ADDRESS = new RegExp(`^(?:https:\\/\\/${HOST}|http:\\/\\/(?:localhost|127\\.0\\.0\\.1|\\[::1\\])(?::\\d{1,5})?)${AT}`);
const ENDPOINT_RULE = 'must be { "baseUrl": "<http:// or https:// address>" }, where the server takes a key with { "file": "<absolute path>" } or { "command": ["<absolute program>", "<arg>", ...] } beside it, which name the key and never hold it; the address has no user, query or fragment, and with a key it is https:// outside this machine';

export type SessionSettings = {
  pluginAgent: string;
  workerPermissionMode: string;
  // The source of each credential of a sandboxed worker, null when unset:
  // tokens and models hold the set ones by provider name.
  workers: { tokens: Record<string, TokenSource>; models: Partial<Record<ModelRoute, ModelSource>> } & Record<typeof SECRETS[number], Secret | null>;
  session: string;
  // The sandbox a plain session worker's agent CLI runs in (providers/sandbox): none, srt, podman or docker; the only hosts an srt worker
  // reaches, none for its open network; the engine network a container sandbox joins, null for the engine's own; and the OCI runtime its container runs under, null for
  // the engine's default.
  sandbox: string;
  sandboxDomains: string[];
  sandboxNetwork: string | null;
  sandboxRuntime: string | null;
  terminalCommand: string[] | null;
  containerEngine: string | null;
  worktreesBesideClone: boolean;
};
export const SESSION_EFFECTS: Record<string, Effect[]> = Object.fromEntries(['workerPermissionMode', 'workers', 'session', 'sandbox', 'sandboxDomains', 'sandboxNetwork', 'sandboxRuntime', 'terminalCommand'].map((key) => [key, ['security']]));

// The GitHub App under which the owner lets the watcher approve (workers.tokens.github.app.approve), null without one or on another host.
export function approvingApp({ workers, providers }: { workers: SessionSettings['workers']; providers: { repository: string } }): GithubApp | null {
  const source = workers.tokens['github'];
  return providers.repository === 'github' && source && 'app' in source && source.app.approve === true ? source.app : null;
}

// Why sandbox cannot hold the workers of session (unset: plain), or null where it can: every sandbox holds the plain provider's, and
// srt the terminal provider's on Linux only, where bubblewrap gives the worker a terminal of its own; on macOS it would need srt's
// allowPty, which opens every terminal of the user to the worker.
export function sandboxSessionWhy(sandbox: string, session: string | undefined, platform: string = process.platform): string | null {
  const name = session ?? 'plain';
  if (sandbox === 'none' || name === 'plain') return null;
  if (name === 'terminal' && sandbox === 'srt') return platform === 'linux' ? null : `srt holds a terminal session's worker on Linux only, as on ${platform} it would reach every terminal of the user: use session plain for a sandboxed worker there`;
  return `${sandbox} runs the plain session provider's workers only${name === 'terminal' ? ', and the terminal one\'s under srt on Linux' : ''}`;
}

// What the forms cannot state: how sandbox, session, agents, containerEngine, sandboxDomains, sandboxNetwork and sandboxRuntime go together, and the platform srt runs on.
export function sandboxErrors(doc: Record<string, unknown>): string[] {
  const { sandbox: box, session, containerEngine: engine } = doc;
  const found: string[] = [];
  // A sandbox wraps the plain session provider's workers, srt the terminal one's on Linux too (sandboxSessionWhy).
  if (typeof box === 'string' && box !== 'none' && refusal('sandbox', box) === null) {
    const why = sandboxSessionWhy(box, session === undefined ? undefined : String(session));
    if (why) found.push(`sandbox: ${why}, and session is ${shown(String(session))}`);
    if (box === 'srt' && process.platform !== 'darwin' && process.platform !== 'linux') found.push(`sandbox: srt runs workers on macOS and Linux only, and this machine runs ${process.platform}`);
    if (box === 'srt' && Array.isArray(doc['agents']) && !doc['agents'].includes('claude')) found.push('sandbox: srt runs Claude Code workers only, and agents holds no claude');
  }
  const isEngine = (name: unknown): name is string => CONTAINER_SANDBOXES.includes(name as string);
  if (isEngine(box) && isEngine(engine) && box !== engine) found.push(`containerEngine: the machine checks would watch ${engine}, and sandbox runs the workers on ${box}: set containerEngine to ${box}, or sandbox to ${engine}`);
  if (doc['sandboxDomains'] !== undefined && box !== 'srt') found.push('sandboxDomains: only a worker with sandbox "srt" is held to these hosts; set sandbox to "srt" or remove the list');
  if (doc['sandboxNetwork'] !== undefined && !CONTAINER_SANDBOXES.includes(box as string)) found.push(`sandboxNetwork: only a worker in a container sandbox (${CONTAINER_SANDBOXES.join(', ')}) joins this network; set sandbox to one or remove the key`);
  if (doc['sandboxRuntime'] !== undefined && !CONTAINER_SANDBOXES.includes(box as string)) found.push(`sandboxRuntime: only a worker in a container sandbox (${CONTAINER_SANDBOXES.join(', ')}) runs under this runtime; set sandbox to one or remove the key`);
  return found;
}

// defaultSession: the top-level session, which holds where neither a repository's entry nor its owner's sets one.
export function resolveSession({ user, repo }: Layers): { settings: SessionSettings; defaultSession: string } {
  const defaultSession = (user['session'] as string | undefined) ?? 'plain';
  const session = repo ? sessionOf(entriesIn(user), repo, defaultSession) : defaultSession;
  return {
    settings: {
      pluginAgent: (user['pluginAgent'] as string | undefined) ?? DEFAULT_AGENT,
      workerPermissionMode: (user['workerPermissionMode'] as string | undefined) ?? 'auto',
      workers: { tokens: Object.fromEntries(entries((user['workers'] as { tokens?: Record<string, TokenSource> } | undefined)?.tokens ?? {})) as Record<string, TokenSource>, models: Object.fromEntries(entries((user['workers'] as { models?: Record<string, ModelSource> } | undefined)?.models ?? {})), ...Object.fromEntries(SECRETS.map((key) => [key, (user['workers'] as Record<string, Secret> | undefined)?.[key] ?? null])) as Record<typeof SECRETS[number], Secret | null> },
      session,
      sandbox: (user['sandbox'] as string | undefined) ?? 'none',
      sandboxDomains: (user['sandboxDomains'] as string[] | undefined) ?? [],
      sandboxNetwork: (user['sandboxNetwork'] as string | undefined) ?? null,
      sandboxRuntime: (user['sandboxRuntime'] as string | undefined) ?? null,
      terminalCommand: (user['terminalCommand'] as string[] | undefined) ?? null,
      containerEngine: (user['containerEngine'] as string | undefined) ?? null,
      worktreesBesideClone: user['worktreesBesideClone'] === true,
    },
    defaultSession,
  };
}

const SECRET_DESCRIPTIONS: Record<typeof SECRETS[number], string> = {
  signingKey: 'The private SSH key a sandboxed worker signs commits with, without a passphrase.',
  claudeToken: 'A sandboxed Claude worker\'s token, from claude setup-token.',
  codexToken: 'A container-sandboxed Codex worker\'s OpenAI API key, billed at API rates.',
  antigravityToken: 'A container-sandboxed Antigravity worker\'s Gemini API key, billed at API rates (experimental, untested live).',
};
const TOKEN_TITLES: Record<string, string> = { github: 'GitHub', gitlab: 'GitLab', gitea: 'Gitea', forgejo: 'Forgejo', azure: 'Azure DevOps', linear: 'Linear', jira: 'Jira' };
const SECRET_TITLES: Record<typeof SECRETS[number], string> = { signingKey: 'Commit signing key', claudeToken: 'Claude worker token', codexToken: 'Codex API key', antigravityToken: 'Antigravity API key' };
// An object of exactly the given keys, without a comment key.
const exactly = (properties: Record<string, Schema>, description?: string): Schema => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties, ...(description === undefined ? {} : { description }) });
// A secret's source: a file or a command that prints it.
export const SECRET_FILE = pattern(ABSOLUTE, 'The absolute path of a file only you can read.');
export const SECRET_COMMAND: Schema = { type: 'array', minItems: 1, prefixItems: [pattern(ABSOLUTE, 'The absolute path of the program.')], items: strings, description: 'A program and its arguments, run with no shell, that prints the secret.' };
export const secretSchema = (description: string): Schema => ruled(SECRET_RULE, { anyOf: [exactly({ file: SECRET_FILE }), exactly({ command: SECRET_COMMAND })], description });
// An own endpoint's address, alone or with the source of its key.
const endpointSchema = (description: string): Schema => {
  const keyed = pattern(KEYED_ADDRESS, 'The address, https:// outside this machine.');
  return ruled(ENDPOINT_RULE, { anyOf: [exactly({ baseUrl: pattern(ADDRESS, 'The address of a server that takes no key.') }), exactly({ baseUrl: keyed, file: SECRET_FILE }), exactly({ baseUrl: keyed, command: SECRET_COMMAND })], description });
};
const MODEL_TITLES: Record<ModelRoute, string> = { openrouter: 'OpenRouter key', deepseek: 'DeepSeek key', moonshotai: 'Moonshot AI key', zai: 'Z.ai key', minimax: 'MiniMax key', alibaba: 'Alibaba Cloud key', mistral: 'Mistral key', 'openai-compatible': 'Your own model endpoint' };
// approve alone may be left out.
const APP_FORM: Schema = { ...exactly({ client: pattern(APP_CLIENT, 'The GitHub App client ID.'), key: secretSchema('The GitHub App RSA private key.'), approve: bool('On lets the watcher open a flow run\'s pull request as the App and approve it under your login once it may merge it, where the branch asks for one approval.', false) }, 'A GitHub App that mints short-lived repository-scoped tokens.'), required: ['client', 'key'] };
export const SESSION_FORM: Schema = ruled(refusal('session', undefined)!.replace(/^session: /, ''), { anyOf: [{ enum: [...PROVIDERS] }, pattern(EXTENSION_PROVIDER, 'A session provider of an approved extension, <extension id>/<provider>.')], description: 'Where the watcher runs a worker\'s session.' });
export const sessionForms = (d: SessionSettings): Record<string, Schema> => ({
  pluginAgent: named('Agent for plugin installs', { enum: [...PLUGIN_AGENTS], default: d.pluginAgent, description: 'The agent whose plugin install the cedarloom command runs.' }),
  workerPermissionMode: named('Claude worker permissions', { enum: [...WORKER_MODES], default: d.workerPermissionMode, description: 'The permission mode a Claude worker runs in.' }),
  workers: named('Worker credentials', fields({
    tokens: named('Code and issue tokens', fields(Object.fromEntries(TOKEN_PROVIDERS.map((name) => [name, named(`${TOKEN_TITLES[name]} token`, name === 'github'
      ? ruled(GITHUB_TOKEN_RULE, { anyOf: [secretSchema('A sandboxed worker\'s token for the github provider, narrowed to the watched repositories.'), exactly({ app: APP_FORM }, 'A GitHub App credential.')], description: 'A sandboxed worker\'s GitHub token source: a secret file/command or a GitHub App { app: { client, key, approve } }.' })
      : secretSchema(`The token for the ${name} provider, narrowed to the watched repositories: a sandboxed worker's, and the watcher's where its environment has none.`))])), 'The token of each repository and issue provider, by provider name: a sandboxed worker gets those of its repository, and the watcher reads those its environment lacks.')),
    models: named('Open model keys', fields(Object.fromEntries(Object.entries(MODEL_ENV).map(([name, env]) => [name, named(MODEL_TITLES[name as ModelRoute], 'baseUrl' in env
      ? endpointSchema('The address of your own OpenAI-compatible endpoint, as OpenCode workers and the watcher reach it, with its key where it takes one.')
      : secretSchema(`The API key of the ${name} route, for the watcher's route check and its OpenCode workers.`))])), 'The key of each open-model route, by its OpenCode provider id: the watcher checks the route with it where its environment has none, and hands it to OpenCode workers and to no other agent.')),
    ...Object.fromEntries(SECRETS.map((key) => [key, named(SECRET_TITLES[key], secretSchema(SECRET_DESCRIPTIONS[key]))])),
  }, 'The credentials of a sandboxed worker, and the keys of the open-model routes.')),
  session: named('Where sessions run', { ...SESSION_FORM, default: d.session }),
  sandbox: named('Worker sandbox', { enum: [...SANDBOXES], default: d.sandbox, description: 'What a plain session worker runs inside: none, srt (macOS and Linux, Claude workers only), or podman or docker, a container of the repository\'s shared dev container image (Claude, Codex or experimental Antigravity workers).' }),
  // An empty list would read as no hosts and open the network: only a missing key means open.
  sandboxDomains: named('Hosts sandbox may reach', ruled('must be a non-empty list of host names, as api.example.com or *.example.com, with no scheme, port or path; leave it out for the open network', { type: 'array', minItems: 1, items: pattern(HOST_NAME, 'A host name, as api.example.com or *.example.com.'), description: 'The only hosts a worker with sandbox srt reaches; unset, its network stays open.' })),
  sandboxNetwork: named('Container network', ruled('must be the name of an engine network, as none, of letters, digits, ., _ and -', { ...pattern(NETWORK, 'An engine network name, as none.'), description: 'The engine network a worker in a container sandbox joins, as none; unset, the engine\'s own, which is open.' })),
  sandboxRuntime: named('Container runtime', ruled('must be the name of a runtime the engine knows, as runsc, of letters, digits, ., _ and -', { ...pattern(RUNTIME, 'The name of a runtime the engine knows, as runsc.'), description: 'The OCI runtime a worker in a container sandbox runs under, as runsc for gVisor, experimental but for runsc on Docker; unset, the engine\'s default.' })),
  terminalCommand: named('Command opening a terminal', ruled('must be a list of non-empty strings, the program first', { type: 'array', items: strings, minItems: 1, description: 'The command that opens a terminal, the program first; the platform default when unset.' })),
  worktreesBesideClone: named('Worktrees beside the clone', bool('On puts worker worktrees beside the clone.', d.worktreesBesideClone)),
  containerEngine: named('Container engine to check', ruled(`must be ${CONTAINER_SANDBOXES.map((e) => `"${e}"`).join(' or ')}, the engines the machine checks know`, { enum: [...CONTAINER_SANDBOXES], description: 'The container engine whose failure holds the watcher\'s starts; with sandbox podman or docker, that same one.' })),
});
