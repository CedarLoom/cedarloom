// The tokens of the repository and issue providers the watcher polls. Its service file holds none, so the watcher reads each its
// environment lacks from the user config's workers.tokens, by reference.
import type { Hosted } from '@cedarloom/contracts/names';
import { PROVIDER_ENV } from '@cedarloom/config/policy';
import { refusedTokens } from '@cedarloom/providers/registry';
import { workerTools } from '@cedarloom/providers/session/registry';
import { modeOf } from '@cedarloom/shared/order';
import { type Config, type Memory, message, namesOf, note, watchEntries } from './common.mts';

// The providers whose own CLI keeps the login: gh for GitHub, glab for GitLab's repositories, not for its issues.
const OWN_LOGIN: Record<Hosted, string[]> = { repository: ['github', 'gitlab'], issues: ['github'] };

// The variable of each token the watched repositories and the outside trackers need, with its provider.
function needed(cfg: Pick<Config, 'owners' | 'repos' | 'providers' | 'issueMap'>): Map<string, string> {
  const own = [...watchEntries(cfg).values()].filter(([repo]) => modeOf(cfg, repo) !== 'off').flatMap(([repo]) => {
    // A repository whose config is refused is not polled, and its poll says why.
    try { return [namesOf(repo)]; } catch { return []; }
  });
  // An owner's repositories without an entry are listed and polled on the user config's own providers.
  if (Object.values(cfg.owners).some((o) => o.workMode !== 'off')) own.push(cfg.providers);
  const pairs = [...own.flatMap((names) => Object.entries(names) as [Hosted, string][]), ...Object.values(cfg.issueMap).map((t): [Hosted, string] => ['issues', t.issues])];
  return new Map(pairs.flatMap(([capability, name]) => (OWN_LOGIN[capability].includes(name) ? [] : [[PROVIDER_ENV[name]!.token(undefined), name]])));
}

// Why start may not start the watcher: each needed token that neither has, the environment it runs in, nor workers.tokens names, and each
// whose reference gives none. service: whether that environment is a service manager's, which gets no token of this one.
export function lackingTokens(cfg: Config, has: (variable: string) => boolean, service: boolean): string[] {
  return [...needed(cfg)].flatMap(([variable, name]) => {
    if (has(variable)) return [];
    try {
      if (workerTools.providerToken(name) !== null) return [];
    } catch (e) { return [`${variable}: ${message(e)}`]; }
    return [`${variable} is ${service && process.env[variable] ? 'set in this session alone, and the service gets no token from it' : 'not set'}: save the token in a file only you can read, then cedarloom config set workers.tokens.${name} '{"file":"<its absolute path>"}'`];
  });
}

// The time left before a token's end at which the watcher reads it again. The Azure CLI prints the token it has until 5 minutes before its end.
const RENEW_MS = 5 * 60_000;
// When a token ends (ms since the epoch), by the exp of a JWT, as a Microsoft Entra token is; Infinity for one that names no end.
function endOf(token: string): number {
  try { return Number((JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')) as { exp?: unknown }).exp) * 1000 || Infinity; } catch { return Infinity; }
}
// Each token the watcher put in its environment, by its variable; again: whether it was read because its host refused the one before.
const placed = new Map<string, { token: string; again: boolean }>();

// Puts each needed token the watcher's environment lacks there, from its reference, and reads it again before its end, or once after its
// host refused it: a second refusal waits for the token's end or a restart. One that cannot be read is the owner's step, and is read
// again on the next poll.
export function readTokens(cfg: Config, memory: Pick<Memory, 'seen'>) {
  for (const [variable, name] of needed(cfg)) {
    const held = process.env[variable], own = placed.get(variable);
    let again = false;
    if (held) {
      if (own?.token !== held) continue;
      if (endOf(held) - Date.now() > RENEW_MS) {
        if (!refusedTokens.has(held)) continue;
        if (own.again) {
          note(memory, variable, `refused by its host, as the one before: check workers.tokens.${name} and the token's rights, then cedarloom restart`, 'error', 'owner');
          continue;
        }
        again = true;
      }
    }
    let why = `not set, and workers.tokens.${name} names none`;
    try {
      const token = workerTools.providerToken(name);
      if (token !== null && endOf(token) <= Date.now()) throw new Error(`workers.tokens.${name} gives a token that has ended: name a command that prints a new one`);
      if (token !== null) {
        process.env[variable] = token;
        placed.set(variable, { token, again });
        if (held) refusedTokens.delete(held);
        if (memory.seen.has(variable)) note(memory, variable, 'read');
        continue;
      }
    } catch (e) { why = message(e); }
    note(memory, variable, why, 'error', 'owner');
  }
}
