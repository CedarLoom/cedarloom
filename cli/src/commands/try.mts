// cedarloom try: runs a pull request on this computer for the user and cleans up after it.
import { issueArg, scan, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { forward } from '../forward.mts';
import { pluginScript } from '../plugin.mts';

const USAGE = 'try <owner/repo#n> [--json]';

export default command({
  help: { order: 235, text: `  try <owner/repo#n> [--json]      run a pull request on this computer, by the commands of the repository's try setting: shows its
                                   author, commit and commands and asks first, as they run as you outside any sandbox; opens
                                   its page once it answers; Ctrl-C ends every process and deletes its folder;
                                   where GitHub or GitLab lists a preview, it shows that link and runs nothing` },
  parse(args) {
    const s = scan(args, { json: {} }, USAGE, { max: 1 });
    if (!s.positionals.length) throw new Usage(USAGE);
    const target = issueArg(s.positionals[0], 'a pull request');
    return { name: 'try', target, args: [target, ...(s.has('json') ? ['--json'] : [])] };
  },
  // A signal that stops this command stops the script too, which then cleans up.
  run: (c) => forward(pluginScript('packages/watcher/src/try.mts'), c.args, ['SIGHUP', 'SIGINT', 'SIGQUIT', 'SIGTERM']),
  action: (c) => ({ command: 'try', target: c.target }),
});
