// The GitHub App under which the owner lets the watcher approve pull requests (workers.tokens.github.app.approve): where it counts, what
// GitHub says of it, and the optional step of cedarloom setup that sets it up.
import type { AppRights } from '@cedarloom/contracts/session';
import { escaped } from '@cedarloom/shared/child';
import { type SetKey } from './config-edit.mts';
import type { Offer } from './doctor/branch-rules.mts';
import { isYes, offerRules, type Terminal } from './host-offers.mts';
import { entryNames, pluginScript, type Resolved } from './plugin.mts';
import { started } from './process.mts';
import { userDoc } from './user-config.mts';
import { isObject, same } from './values.mts';

type App = { client: string; key: unknown; approve?: boolean };
const DOCS = 'https://github.com/CedarLoom/cedarloom/blob/main/docs/providers/sandbox.md#your-approval';
// The App of workers.tokens.github, whether or not it approves.
export function appOf(resolved: Pick<Resolved, 'workers'> | undefined): App | undefined {
  const source = resolved?.workers?.tokens?.['github'];
  return isObject(source) && isObject(source['app']) ? source['app'] as App : undefined;
}
const onGithub = (resolved: Resolved, repo: string) => {
  const { repos } = userDoc(), section = isObject(repos) ? Object.entries(repos).find(([k]) => same(k, repo))?.[1] : undefined;
  const own = isObject(section) && isObject(section['providers']) ? section['providers']['repository'] : undefined;
  return (own ?? resolved.providers?.['repository'] ?? 'github') === 'github';
};
// Whether the watcher is to approve in repo.
export const approvesIn = (resolved: Resolved, repo: string) => appOf(resolved)?.approve === true && onGithub(resolved, repo);
// The watched repositories it is to approve in; none where the user config does not say so.
export const approvingRepos = (resolved: Resolved) => entryNames(resolved).filter((repo) => approvesIn(resolved, repo));

// What GitHub says of the App, app's or the user config's own.
export async function rightsOf(repos: string[], app?: App): Promise<AppRights> {
  const out = await started(process.execPath, [pluginScript('packages/providers/src/session/app-check.mts')], { timeout: 60_000, killSignal: 'SIGKILL', input: JSON.stringify({ repos, ...(app ? { app } : {}) }) });
  if (out.status !== 0) throw new Error(out.stderr.trim().split('\n')[0] || 'no answer');
  return JSON.parse(out.stdout) as AppRights;
}
const NEEDED: Record<string, string> = { contents: 'write', pull_requests: 'write' };
// The rights of permissions past those a worker's token asks for: each lets whoever holds the App's key do more than a worker may.
export const tooMany = (permissions: Record<string, string>) => Object.entries(permissions).filter(([name, level]) => NEEDED[name] !== level && !(name in NEEDED && level === 'read') && !(name === 'metadata' && level === 'read')).map(([name, level]) => `${name} ${level}`).sort();
// The rights a worker's token asks for that permissions lack.
export const tooFew = (permissions: Record<string, string>) => Object.entries(NEEDED).filter(([name, level]) => permissions[name] !== level).map(([name, level]) => `${name} ${level}`);

type Step = { repo: string; app: App | undefined; token: boolean; sandboxed: boolean; rule: Offer | undefined };
type Deeds = Terminal & { rights(app?: App): Promise<AppRights>; set(edit: SetKey): void };
// The optional step of cedarloom setup: what it brings and costs, then the App in the user config and the branch rule, each shown first and
// changed only after a yes of its own. The App comes first, as the rule without it stops the watcher's merges. How many rule changes the
// host took and refused.
export async function offerApproval({ repo, app, token, sandboxed, rule }: Step, terminal: Deeds): Promise<{ sent: number; failed: number }> {
  const { say, ask, rights, set } = terminal, none = { sent: 0, failed: 0 };
  if (app?.approve && !rule) return none;
  say([
    '\noptional: GitHub tells your approval from an agent\'s, through a GitHub App of your own',
    '  gain: a sandboxed worker holds the App\'s token and never your login, and the watcher opens its pull requests as the App. A rule on the default branch then asks for one approval, which GitHub takes from no account for its own pull request. The watcher approves under your login only a commit that autonomy.actions.merge and the merge grade let it merge, and each push needs a new approval',
    '  cost: you register the App, keep its key on this machine and renew it by hand. A pull request you open yourself, also one open now, then needs the approval of another account. GitHub enforces the rule in a private repository on a paid plan only',
    ...(sandboxed ? [] : ['  first: set sandbox in the user config, as a worker without a sandbox has your login and could approve its own work']),
    `  by hand: register and install the App, and name yourself in CODEOWNERS: ${DOCS}`,
  ].join('\n'));
  if (!isYes(await ask('Set this up? [y/N] '))) { say('not set'); return none; }
  if (!app?.approve) {
    const client = app?.client ?? (await ask('The App\'s client ID (starts with Iv): ')).trim();
    const file = app ? '' : client && (await ask('The absolute path of its private key file: ')).trim();
    if (!app && !file) { say('not set'); return none; }
    const named: App = { client, key: app?.key ?? { file } };
    let found: AppRights;
    try { found = await (app ? rights() : rights(named)); } catch (e) { say(`not set: the App was not read: ${escaped((e as Error).message)}`); return { sent: 0, failed: 1 }; }
    const at = found.repos[repo], lacks = at ? tooFew(at.permissions) : [];
    if (!at || lacks.length) { say(`not set: the App ${escaped(found.login)} ${at ? `lacks ${lacks.join(', ')} on` : 'is not installed on'} ${repo}`); return { sent: 0, failed: 1 }; }
    const extra = tooMany({ ...found.permissions, ...at.permissions });
    if (extra.length) say(`the App ${escaped(found.login)} has more rights than it needs: ${escaped(extra.join(', '))}. Take them off on its page`);
    // A command's arguments are not shown, so the App in place gets the one key it lacks.
    const change: SetKey = app ? { name: 'config set', scope: 'user', key: ['workers', 'tokens', 'github', 'app', 'approve'], value: true } : { name: 'config set', scope: 'user', key: ['workers', 'tokens', 'github'], value: { app: { ...named, approve: true } } };
    say(`the change in your user config${token ? ', in place of the token there' : ''}: set ${change.key.join('.')} ${escaped(JSON.stringify(change.value))}`);
    if (!isYes(await ask('Write it? [y/N] '))) { say('not set'); return none; }
    set(change);
  }
  return rule ? offerRules([rule], terminal) : none;
}
