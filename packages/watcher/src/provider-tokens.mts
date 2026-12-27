// The tokens of the repository and issue providers the watcher polls. Its service file holds none, so the watcher reads each its
// environment lacks from the user config's workers.tokens, by reference.
import type { Hosted } from '@cedarloom/contracts/names';
import { PROVIDER_ENV } from '@cedarloom/config/policy';
import { workerTools } from '@cedarloom/providers/session/registry';
import { modeOf } from '@cedarloom/shared/order';
import { type Config, type Memory, message, namesOf, note, watchEntries } from './common.mts';

// The providers whose own CLI keeps the login: gh for GitHub, glab for GitLab's repositories, not for its issues.
const OWN_LOGIN: Record<Hosted, string[]> = { repository: ['github', 'gitlab'], issues: ['github'] };

// The variable of each token the watched repositories and the outside trackers need, with its provider.
function needed({ watch, providers, issueMap }: Pick<Config, 'watch' | 'providers' | 'issueMap'>): Map<string, string> {
  const own = [...watchEntries(watch).values()].filter(([repo]) => modeOf(watch, repo) !== 'off').flatMap(([repo]) => {
    // A repository whose config is refused is not polled, and its poll says why.
    try { return [namesOf(repo)]; } catch { return []; }
  });
  // An owner's repositories without an entry are listed and polled on the user config's own providers.
  if (Object.values(watch.owners).some((o) => o.workMode !== 'off')) own.push(providers);
  const pairs = [...own.flatMap((names) => Object.entries(names) as [Hosted, string][]), ...Object.values(issueMap).map((t): [Hosted, string] => ['issues', t.issues])];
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

// Puts each needed token the watcher's environment lacks there, from its reference. One that cannot be read is the owner's step, and is
// read again on the next poll.
export function readTokens(cfg: Config, memory: Pick<Memory, 'seen'>) {
  for (const [variable, name] of needed(cfg)) {
    if (process.env[variable]) continue;
    let why = `not set, and workers.tokens.${name} names none`;
    try {
      const token = workerTools.providerToken(name);
      if (token !== null) {
        process.env[variable] = token;
        if (memory.seen.has(variable)) note(memory, variable, 'read');
        continue;
      }
    } catch (e) { why = message(e); }
    note(memory, variable, why, 'error', 'owner');
  }
}
