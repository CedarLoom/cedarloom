// The login of the repository host, and of each issue provider on another host: the user config's, and those of providers.issueMap. The
// installed plugin reads them, so none without it, which the plugin check fails.
import { type CheckModule, line, type Machine } from '../doctor.mts';
import { host, otherIssueHosts } from '../plugin.mts';

const repositoryLogin = async () => {
  try { return line('login', true, `logged in to the repository host as ${await host<string>('repository', 'login', null)}`); } catch (e) { return line('login', false, (e as Error).message); }
};
const issueLogins = async (machine: Machine) => Promise.all(otherIssueHosts(await machine.resolved()).map(async ({ name, key }) => {
  try { return line(`login:${name}`, true, `logged in to the ${name} issue host as ${await host<string>('issues', 'login', key)}`); } catch (e) { return line(`login:${name}`, false, `${name} issue host: ${(e as Error).message}`); }
}));
export default { order: 20, run: async (machine) => (machine.own ? (await Promise.all([repositoryLogin(), issueLogins(machine)])).flat() : []) } satisfies CheckModule;
