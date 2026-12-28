// cedarloom sign-in: runs an agent's own sign-in command for the owner.
import { AGENTS, isAgent } from '@cedarloom/hosts/registry';
import { scan, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { forward } from '../forward.mts';
import { pluginScript } from '../plugin.mts';

const USAGE = `sign-in <${AGENTS.join(' | ')}> --confirm [--json]`;

export default command({
  help: { order: 305, text: `  sign-in <agent> --confirm [--json]
                                   run the agent's own sign-in command (claude or codex; another agent's is named to run by hand): prints its
                                   link, then reads the code as a JSON line on standard input where it asks for one; --confirm is your
                                   confirmation, which an agent's session cannot give` },
  parse(args) {
    const s = scan(args, { confirm: {}, json: {} }, USAGE, { max: 1 }), [agent] = s.positionals;
    // The wrong word is not repeated: it may be a code.
    if (!isAgent(agent)) throw new Usage(USAGE);
    if (!s.has('confirm')) throw new Usage(`--confirm is missing, your confirmation in a terminal; ${USAGE}`);
    return { name: 'sign-in', agent, args: [agent, '--confirm', ...(s.has('json') ? ['--json'] : [])] };
  },
  // A signal that stops this command stops the script too, which then ends the sign-in.
  run: (c) => forward(pluginScript('packages/providers/src/accounts/sign-in.mts'), c.args, ['SIGHUP', 'SIGINT', 'SIGTERM']),
  action: (c) => ({ command: 'sign-in', target: c.agent }),
});
