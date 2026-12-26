// The login of the repository host, the GitHub App under which the watcher approves, and the login of each issue provider on another host: the user config's, and those of providers.issueMap. The
// installed plugin reads them, so none without it, which the plugin check fails.
import { type Check, type CheckModule, line, type Machine } from '../doctor.mts';
import { escaped } from '@cedarloom/shared/child';
import { approvingRepos, rightsOf, tooFew, tooMany } from '../approving-app.mts';
import { host, otherIssueHosts } from '../plugin.mts';

const repositoryLogin = async () => {
  try { return line('login', true, `logged in to the repository host as ${await host<string>('repository', 'login', null)}`); } catch (e) { return line('login', false, (e as Error).message); }
};
const issueLogins = async (machine: Machine) => Promise.all(otherIssueHosts(await machine.resolved()).map(async ({ name, key }) => {
  try { return line(`login:${name}`, true, `logged in to the ${name} issue host as ${await host<string>('issues', 'login', key)}`); } catch (e) { return line(`login:${name}`, false, `${name} issue host: ${(e as Error).message}`); }
}));
// The App whose pull requests the watcher approves: that GitHub knows it, that it is installed on each repository it is to work in, and
// that it holds the rights a worker's token asks for and no more. No line where the user config lets the watcher approve nothing.
const approvingApp = async (machine: Machine): Promise<Check[]> => {
  const resolved = await machine.resolved(), repos = resolved ? approvingRepos(resolved) : [];
  if (!repos.length) return [];
  try {
    const { login, permissions, repos: at } = await rightsOf(repos), app = `the GitHub App ${login}`;
    const absent = repos.filter((repo) => !at[repo]), extra = tooMany(Object.assign({}, permissions, ...repos.map((repo) => at[repo]?.permissions)) as Record<string, string>);
    const lacking = repos.flatMap((repo) => { const few = at[repo] ? tooFew(at[repo].permissions) : []; return few.length ? [`${repo}: ${few.join(', ')}`] : []; });
    const wide = repos.filter((repo) => at[repo]?.all);
    return [
      { id: 'app', status: absent.length || lacking.length ? 'fail' : 'pass', text: escaped(absent.length || lacking.length ? [...(absent.length ? [`${app} is not installed on ${absent.join(', ')}, so no worker and no approval works there: install it on its page`] : []), ...(lacking.length ? [`${app} lacks rights (${lacking.join('; ')}): grant them on its page and accept them on the installation's`] : [])].join('. ') : `${app} opens the pull requests the watcher approves`) },
      ...(extra.length || wide.length ? [{ id: 'app-rights', status: 'warn' as const, text: escaped([...(extra.length ? [`${app} has more rights than it needs: ${extra.join(', ')}. Leave it Contents and Pull requests, read and write`] : []), ...(wide.length ? [`${app} is installed on every repository of the account of ${wide.join(', ')}: select the watched ones alone`] : [])].join('. ')) }] : []),
    ];
  } catch (e) { return [line('app', false, escaped(`the GitHub App of workers.tokens.github was not read, so the watcher opens and approves no pull request as it: ${(e as Error).message}`))]; }
};
export default { order: 20, run: async (machine) => (machine.own ? (await Promise.all([repositoryLogin(), approvingApp(machine), issueLogins(machine)])).flat() : []) } satisfies CheckModule;
