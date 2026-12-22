// Session: where and how a worker's session runs, its sandbox and its credentials, and the agent whose plugin install the command runs.
import { EXTENSION_PROVIDER, HOSTED, names, refusal } from '@cedarloom/contracts/names';
import { HOST_NAME } from '@cedarloom/contracts/origins';
import { CONTAINER_SANDBOXES, NETWORK, SANDBOXES } from '@cedarloom/contracts/sandbox';
import { type GithubApp, PROVIDERS, type Secret } from '@cedarloom/contracts/session';
import { WORKER_MODES } from '@cedarloom/hosts/claude';
import { DEFAULT_AGENT } from '@cedarloom/hosts/registry';
import { sessionOf, type Watch } from '@cedarloom/shared/order';
import { ABSOLUTE, bool, type Effect, entries, fields, isObject, isStrings, type Layer, type Layers, pattern, type Schema, shown, type Sources, strings, unknownKeys } from './values.mts';

// The agents whose plugin install the cedarloom command runs (pluginAgent), claude by default.
const PLUGIN_AGENTS = ['claude', 'codex', 'antigravity'];
// The credentials a sandboxed worker gets (packages/providers/src/session/credentials.mts), each named by a file or a command, never given as the secret:
// these, and workers.tokens, the token of each repository and issue provider by its name (TOKEN_PROVIDERS).
export const SECRETS = ['signingKey', 'claudeToken', 'codexToken', 'antigravityToken'] as const;
const TOKEN_PROVIDERS = [...new Set(HOSTED.flatMap((c) => names(c)))];
type AppSource = { app: GithubApp };
export type TokenSource = Secret | AppSource;
const APP_CLIENT = /^Iv[0-9A-Za-z.]{2,64}$/;
const SECRET_RULE = 'must be { "file": "<absolute path>" } or { "command": ["<absolute program>", "<arg>", ...] }, which name the secret and never hold it';
const GITHUB_TOKEN_RULE = `${SECRET_RULE}, or { "app": { "client": "<GitHub App client ID>", "key": <file or command> } }`;
// Whether v names a secret by a file or a command, each by an absolute path. The error for it never shows v, which may be the secret.
const isSecret = (v: unknown): v is Secret => isObject(v) && Object.keys(v).length === 1
  && ((typeof v['file'] === 'string' && v['file'].startsWith('/')) || (isStrings(v['command']) && (v['command'] as string[])[0]?.startsWith('/') === true));
const isAppSource = (v: unknown): v is AppSource => isObject(v) && Object.keys(v).length === 1 && isObject(v['app'])
  && Object.keys(v['app']).length === 2 && typeof v['app']['client'] === 'string' && APP_CLIENT.test(v['app']['client']) && isSecret(v['app']['key']);

export type SessionSettings = {
  pluginAgent: string;
  workerPermissionMode: string;
  // The source of each credential of a sandboxed worker, null when unset:
  // tokens holds the set ones by provider name.
  workers: { tokens: Record<string, TokenSource> } & Record<typeof SECRETS[number], Secret | null>;
  session: string;
  // The sandbox a plain session worker's agent CLI runs in (providers/sandbox): none, srt, podman or docker; the only hosts an srt worker
  // reaches, none for its open network; and the engine network a container sandbox joins, null for the engine's own.
  sandbox: string;
  sandboxDomains: string[];
  sandboxNetwork: string | null;
  terminalCommand: string[] | null;
  containerEngine: string | null;
  worktreesBesideClone: boolean;
};
export const SESSION_EFFECTS: Record<string, Effect[]> = Object.fromEntries(['workerPermissionMode', 'workers', 'session', 'sandbox', 'sandboxDomains', 'sandboxNetwork', 'terminalCommand'].map((key) => [key, ['security']]));

// Why sandbox cannot hold the workers of session (unset: plain), or null where it can: every sandbox holds the plain provider's, and
// srt the terminal provider's on Linux only, where bubblewrap gives the worker a terminal of its own; on macOS it would need srt's
// allowPty, which opens every terminal of the user to the worker.
export function sandboxSessionWhy(sandbox: string, session: string | undefined, platform: string = process.platform): string | null {
  const name = session ?? 'plain';
  if (sandbox === 'none' || name === 'plain') return null;
  if (name === 'terminal' && sandbox === 'srt') return platform === 'linux' ? null : `srt holds a terminal session's worker on Linux only, as on ${platform} it would reach every terminal of the user: use session plain for a sandboxed worker there`;
  return `${sandbox} runs the plain session provider's workers only${name === 'terminal' ? ', and the terminal one\'s under srt on Linux' : ''}`;
}

export const pluginAgentErrors = (doc: Record<string, unknown>): string[] => {
  const found: string[] = [];
  if (doc['pluginAgent'] !== undefined && !PLUGIN_AGENTS.includes(doc['pluginAgent'] as string)) found.push(`pluginAgent: must be one of ${PLUGIN_AGENTS.join(', ')}`);
  return found;
};
// The errors of workerPermissionMode, workers, session, the sandbox settings, terminalCommand and worktreesBesideClone.
export function sessionErrors(doc: Record<string, unknown>): string[] {
  const found: string[] = [];
  const mode = doc['workerPermissionMode'];
  if (mode !== undefined && !WORKER_MODES.includes(mode as string)) found.push(`workerPermissionMode: must be one of ${WORKER_MODES.join(', ')}`);
  const workers = doc['workers'];
  if (workers !== undefined) {
    const bad = unknownKeys(workers, 'workers', ['tokens', ...SECRETS]);
    if (bad.length || !isObject(workers)) found.push(...bad);
    else {
      for (const key of SECRETS) if (workers[key] !== undefined && !isSecret(workers[key])) found.push(`workers.${key}: ${SECRET_RULE}`);
      const tokens = workers['tokens'];
      if (tokens !== undefined) {
        const badTokens = unknownKeys(tokens, 'workers.tokens', TOKEN_PROVIDERS);
        if (badTokens.length || !isObject(tokens)) found.push(...badTokens);
        else for (const [name, source] of entries(tokens)) if (!(isSecret(source) || (name === 'github' && isAppSource(source)))) found.push(`workers.tokens.${name}: ${name === 'github' ? GITHUB_TOKEN_RULE : SECRET_RULE}`);
      }
    }
  }
  const session = doc['session'];
  // Extension store approval is verified where the provider runs, not during config load.
  const unknownSession = session === undefined ? null : refusal('session', session);
  if (unknownSession) found.push(unknownSession);
  // A sandbox wraps the plain session provider's workers, srt the terminal one's on Linux too (sandboxSessionWhy); srt runs on macOS and
  // Linux.
  const box = doc['sandbox'];
  const unknownBox = box === undefined ? null : refusal('sandbox', box);
  if (unknownBox) found.push(unknownBox);
  else if (box !== undefined && box !== 'none') {
    const why = sandboxSessionWhy(box as string, session === undefined ? undefined : String(session));
    if (why) found.push(`sandbox: ${why}, and session is ${shown(String(session))}`);
    if (box === 'srt' && process.platform !== 'darwin' && process.platform !== 'linux') found.push(`sandbox: srt runs workers on macOS and Linux only, and this machine runs ${process.platform}`);
  }
  const domains = doc['sandboxDomains'];
  // An empty list would read as no hosts and open the network: only a missing key means open.
  if (domains !== undefined && !(Array.isArray(domains) && domains.length > 0 && domains.every((d) => typeof d === 'string' && HOST_NAME.test(d)))) found.push('sandboxDomains: must be a non-empty list of host names, as api.example.com or *.example.com, with no scheme, port or path; leave it out for the open network');
  else if (domains !== undefined && box !== 'srt') found.push('sandboxDomains: only a worker with sandbox "srt" is held to these hosts; set sandbox to "srt" or remove the list');
  const network = doc['sandboxNetwork'];
  if (network !== undefined && !(typeof network === 'string' && NETWORK.test(network))) found.push('sandboxNetwork: must be the name of an engine network, as none, of letters, digits, ., _ and -');
  else if (network !== undefined && !CONTAINER_SANDBOXES.includes(box as string)) found.push(`sandboxNetwork: only a worker in a container sandbox (${CONTAINER_SANDBOXES.join(', ')}) joins this network; set sandbox to one or remove the key`);
  if (doc['terminalCommand'] !== undefined && !(isStrings(doc['terminalCommand']) && (doc['terminalCommand'] as string[]).length > 0)) found.push('terminalCommand: must be a list of non-empty strings, the program first');
  if (doc['worktreesBesideClone'] !== undefined && typeof doc['worktreesBesideClone'] !== 'boolean') found.push('worktreesBesideClone: must be true or false');
  return found;
}
export const engineErrors = (doc: Record<string, unknown>): string[] => {
  const found: string[] = [];
  if (doc['containerEngine'] !== undefined && !CONTAINER_SANDBOXES.includes(doc['containerEngine'] as string)) found.push(`containerEngine: must be ${CONTAINER_SANDBOXES.map((e) => `"${e}"`).join(' or ')}, the engines the machine checks know`);
  return found;
};

// defaultSession: the top-level session, which a watch entry without its own takes.
export function resolveSession({ user, repo }: Layers, watch: Watch): { settings: SessionSettings; sources: Sources; defaultSession: string } {
  const defaultSession = (user['session'] as string | undefined) ?? 'plain';
  const session = repo ? sessionOf(watch, repo, defaultSession) : defaultSession;
  const sessionSource: [string, Layer][] = repo && session !== defaultSession ? [['session', 'user']] : [];
  return {
    settings: {
      pluginAgent: (user['pluginAgent'] as string | undefined) ?? DEFAULT_AGENT,
      workerPermissionMode: (user['workerPermissionMode'] as string | undefined) ?? 'auto',
      workers: { tokens: Object.fromEntries(entries((user['workers'] as { tokens?: Record<string, TokenSource> } | undefined)?.tokens ?? {})) as Record<string, TokenSource>, ...Object.fromEntries(SECRETS.map((key) => [key, (user['workers'] as Record<string, Secret> | undefined)?.[key] ?? null])) as Record<typeof SECRETS[number], Secret | null> },
      session,
      sandbox: (user['sandbox'] as string | undefined) ?? 'none',
      sandboxDomains: (user['sandboxDomains'] as string[] | undefined) ?? [],
      sandboxNetwork: (user['sandboxNetwork'] as string | undefined) ?? null,
      terminalCommand: (user['terminalCommand'] as string[] | undefined) ?? null,
      containerEngine: (user['containerEngine'] as string | undefined) ?? null,
      worktreesBesideClone: user['worktreesBesideClone'] === true,
    },
    sources: sessionSource,
    defaultSession,
  };
}

const SECRET_DESCRIPTIONS: Record<typeof SECRETS[number], string> = {
  signingKey: 'The private SSH key a sandboxed worker signs commits with, without a passphrase.',
  claudeToken: 'A sandboxed Claude worker\'s token, from claude setup-token.',
  codexToken: 'A container-sandboxed Codex worker\'s OpenAI API key, billed at API rates.',
  antigravityToken: 'A container-sandboxed Antigravity worker\'s Gemini API key, billed at API rates (experimental, untested live).',
};
// A credential's source: a file or a command that prints it.
const secretSchema = (description: string): Schema => ({ anyOf: [
  { type: 'object', additionalProperties: false, required: ['file'], properties: { file: pattern(ABSOLUTE, 'The absolute path of a file only you can read.') } },
  { type: 'object', additionalProperties: false, required: ['command'], properties: { command: { type: 'array', minItems: 1, prefixItems: [pattern(ABSOLUTE, 'The absolute path of the program.')], items: strings, description: 'A program and its arguments, run with no shell, that prints the secret.' } } },
], description });
export const SESSION_FORM: Schema = { anyOf: [{ enum: [...PROVIDERS] }, pattern(EXTENSION_PROVIDER, 'A session provider of an approved extension, <extension id>/<provider>.')], description: 'Where the watcher runs a worker\'s session.' };
export const sessionForms = (d: SessionSettings): Record<string, Schema> => ({
  pluginAgent: { enum: [...PLUGIN_AGENTS], default: d.pluginAgent, description: 'The agent whose plugin install the cedarloom command runs.' },
  workerPermissionMode: { enum: [...WORKER_MODES], default: d.workerPermissionMode, description: 'The permission mode a Claude worker runs in.' },
  workers: fields({
    tokens: fields(Object.fromEntries(TOKEN_PROVIDERS.map((name) => [name, name === 'github'
      ? { anyOf: [secretSchema('A sandboxed worker\'s token for the github provider, narrowed to the watched repositories.'), { ...fields({ app: { ...fields({ client: pattern(APP_CLIENT, 'The GitHub App client ID.'), key: secretSchema('The GitHub App RSA private key.') }, 'A GitHub App that mints short-lived repository-scoped tokens.'), required: ['client', 'key'] } }, 'A GitHub App credential.'), required: ['app'] }], description: 'A sandboxed worker\'s GitHub token source: a secret file/command or a GitHub App { app: { client, key } }.' }
      : secretSchema(`A sandboxed worker's token for the ${name} provider, narrowed to the watched repositories.`)])), 'A sandboxed worker\'s token for each repository and issue provider of its repository, by provider name.'),
    ...Object.fromEntries(SECRETS.map((key) => [key, secretSchema(SECRET_DESCRIPTIONS[key])])),
  }, 'The credentials of a sandboxed worker.'),
  session: { ...SESSION_FORM, default: d.session },
  sandbox: { enum: [...SANDBOXES], default: d.sandbox, description: 'What a plain session worker runs inside: none, srt (macOS and Linux, Claude workers only), or podman or docker, a container of the repository\'s shared dev container image (Claude, Codex or experimental Antigravity workers).' },
  sandboxDomains: { type: 'array', minItems: 1, items: pattern(HOST_NAME, 'A host name, as api.example.com or *.example.com.'), description: 'The only hosts a worker with sandbox srt reaches; unset, its network stays open.' },
  sandboxNetwork: { ...pattern(NETWORK, 'An engine network name, as none.'), description: 'The engine network a worker in a container sandbox joins, as none; unset, the engine\'s own, which is open.' },
  terminalCommand: { type: 'array', items: strings, minItems: 1, description: 'The command that opens a terminal, the program first; the platform default when unset.' },
  worktreesBesideClone: bool('true puts worker worktrees beside the clone.', d.worktreesBesideClone),
  containerEngine: { enum: [...CONTAINER_SANDBOXES], description: 'The container engine whose failure holds the watcher\'s starts.' },
});
