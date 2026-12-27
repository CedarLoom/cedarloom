// cedarloom tickets: the open tickets, each with where it stands and why.
import { TICKET_STATES } from '@cedarloom/shared/ticket-states';
import { repoArg, scan, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { forward } from '../forward.mts';
import { pluginScript, resolving } from '../plugin.mts';
import { readPolledPulls } from '../polled-pulls.mts';
import { watchedRepos } from '../repositories.mts';

export default command({
  help: { order: 507, text: `  tickets [<owner/repo>] [--state <state>]... [--json]
                                   every open ticket of the repository, or of each watched one, by priority with where it stands and why:
                                   ${TICKET_STATES.join(', ')}; it calls no model and changes nothing` },
  parse(args) {
    const usage = `tickets [<owner/repo>] [--state ${TICKET_STATES.join('|')}]... [--json]`;
    const s = scan(args, { state: { value: 'plain', multiple: true }, json: {} }, usage, { max: 1 }), [repo] = s.positionals;
    if (!s.all('state').every((state) => (TICKET_STATES as readonly string[]).includes(state))) throw new Usage(usage);
    return { name: 'tickets', repo: repo === undefined ? null : repoArg(repo), args: s.forwarded() };
  },
  async run(c) {
    const repos = c.repo === null ? await watchedRepos(await resolving(), readPolledPulls()) : [c.repo];
    // An owner whose repositories were not listed set it (warn), and forward sets the script's own.
    const unlisted = process.exitCode;
    await forward(pluginScript('packages/watcher/src/tickets.mts'), [...repos, ...c.args]);
    process.exitCode ||= unlisted;
  },
});
