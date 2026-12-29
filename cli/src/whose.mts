// Whose pull requests and issues the lists show, by whoseWork in the watch entries: with all everyone's, else those the watcher here takes
// as the user's own, with mine-and-shared also the issues of nobody.
import { whoseWork } from '@cedarloom/shared/order';
import { authorLogin } from '@cedarloom/shared/precheck';
import { appOf, rightsOf } from './approving-app.mts';
import { host, type Resolved, resolving, userConfigsOf } from './plugin.mts';
import { queuedIssues } from './starts.mts';
import { storedAnswer, storedEach, storedLogin, storedOnly } from './stored.mts';
import { same } from './values.mts';

type NotRead = (text: string) => void;
type Login = string | null | undefined;

export const listsAll = (cfg: Pick<Resolved, 'watch'>, repo: string) => whoseWork(cfg.watch, repo) === 'all';

// The bot login under which the GitHub App of the user config opens the watcher's pull requests: the last poll's, else GitHub's answer;
// null without an App. Read once per run.
let app: Promise<string | null> | undefined;
export const appLogin = () => (app ??= readAppLogin());
async function readAppLogin(): Promise<string | null> {
  if (!appOf(await resolving())) return null;
  const kept = storedAnswer('page', 'appBot', null, [])?.value;
  if (typeof kept === 'string') return kept;
  if (storedOnly()) throw new Error('the watcher\'s last poll did not store it');
  return (await rightsOf([])).login;
}

// The login at the repository or issue provider of repo; home, the outside tracker whose issues build in repo. Read once per run and provider.
const logins = new Map<string, Promise<string>>();
async function loginAt(capability: 'repository' | 'issues', repo: string, home = repo): Promise<string> {
  const own = await configOf(repo), main = (await resolving()).providers?.['repository'];
  const isMain = same(home, repo) && own.providers?.[capability] === main, at = isMain ? '' : `${capability} ${home.toLowerCase()}`;
  const read = async () => {
    const login = isMain ? await storedLogin() : capability === 'issues' ? await host<string>('issues', 'login', home) : (await storedEach<string>('repository', 'login', [{ repo, args: [] }]))[0];
    if (login instanceof Error) throw login;
    if (!login) throw new Error('the watcher\'s last poll did not store your login');
    return login;
  };
  if (!logins.has(at)) logins.set(at, read());
  return logins.get(at)!;
}
const configOf = async (repo: string): Promise<Resolved> => {
  const own = (await userConfigsOf([repo])).get(repo) ?? new Error('no config printed');
  if (own instanceof Error) throw own;
  return own;
};
// Whether repo is on GitHub, where the App opens pull requests.
export const onGithub = async (repo: string) => ((await configOf(repo)).providers?.['repository'] ?? 'github') === 'github';
const isOneOf = (accounts: Login[]) => (who: Login) => authorLogin(who) !== '' && accounts.some((a) => authorLogin(a) === authorLogin(who));

// Whether an account is the user's own in each of repos: their login's or, on GitHub, their App's bot. One without a login read is left out,
// and what is not read is named to notRead.
export async function ownAuthors(repos: string[], notRead: NotRead): Promise<Map<string, (who: Login) => boolean>> {
  if (!repos.length) return new Map();
  await userConfigsOf(repos);
  const bot = await appLogin().catch((e: Error) => { notRead(`the login of your GitHub App not read, so its pull requests are left out: ${e.message}`); return null; });
  const found = await Promise.all(repos.map(async (repo) => {
    try {
      const login = await loginAt('repository', repo);
      return [[repo, isOneOf([login, (await onGithub(repo)) ? bot : null])] as const];
    } catch (e) { notRead(`${repo}: your pull requests not told from others: ${(e as Error).message}`); return []; }
  }));
  return new Map(found.flat());
}

// Whether an issue of home, repo or the outside tracker whose issues build there, is the user's to answer: assigned to their login or, to
// nobody, opened by their login or App, with mine-and-shared by anyone. One without a known opener counts, so no question goes unseen.
export async function ownIssues(repo: string, home: string): Promise<(issue: { assignees?: string[]; author?: string | null }) => boolean> {
  const cfg = await resolving(), whose = whoseWork(cfg.watch, repo);
  if (whose === 'all') return () => true;
  const isMine = isOneOf([await loginAt('issues', repo, home)]), bot = await appLogin().catch(() => undefined);
  // With the App's login not read, any bot may be it.
  const isApp = (who: string) => (bot === undefined ? authorLogin(who).endsWith('[bot]') : isOneOf([bot])(who));
  return ({ assignees = [], author }) => (assignees.length ? assignees.some(isMine) : whose === 'mine-and-shared' || !author || isMine(author) || isApp(author));
}

// Why the watcher here starts no work on ready issue n of repo, by whoseWork and whom it is assigned to; null where it does.
export async function notTaken(repo: string, n: number): Promise<string | null> {
  const whose = whoseWork((await resolving()).watch, repo), ref = `${repo}#${n}`;
  if (whose === 'all' || queuedIssues().some((entry) => same(entry, ref))) return null;
  const [login, issue] = await Promise.all([loginAt('issues', repo), host<{ assignees?: string[] } | null>('issues', 'issue', repo, repo, n)]);
  const assignees = issue?.assignees;
  if (assignees?.some(isOneOf([login])) || (whose === 'mine-and-shared' && assignees?.length === 0)) return null;
  return `your watcher does not take it: whoseWork is ${whose} for ${repo}, and it is assigned to ${assignees?.join(', ') || 'nobody'}. Assign it to ${login}, or queue it: cedarloom queue add ${ref}`;
}
