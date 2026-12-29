// cedarloom ext: installs, approves and runs extensions.
import { scan, type Spec, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { forward } from '../forward.mts';
import { pluginScript } from '../plugin.mts';

// ext's arguments: add <git url> [--id <id>] [--commit <sha>] [--json], list [--json],
// approve <id> [--commit <sha>] [--confirm <id>], update <id> [--commit <sha>], set <id> <key> <value>, grant <id> <action>, revoke <id> <action>, run <id> <command> [--row <json>] [--input <json>] [--confirm] [--json] or <id> <check> --point <point>, view <id> <view>
// [--json], remove <id>.
// ext.mts checks the URL, commit, command, setting, row, input and id values.
function ext(args: string[]): Ext {
  const [sub, ...rest] = args;
  const plain = { value: 'plain' } as const, text = { value: 'any' } as const;
  // The usage of sub's form; rest holds its flags and exactly names positionals.
  const form = (usage: string, spec: Spec, names: number) => {
    const s = scan(rest, spec, usage, { max: names });
    if (s.positionals.length !== names) throw new Usage(usage);
    return { name: 'ext', args } as const;
  };
  if (sub === 'add') return form('ext add <git url> [--id <id>] [--commit <sha>] [--json]', { id: plain, commit: plain, json: {} }, 1);
  if (sub === 'list') return form('ext list [--json]', { json: {} }, 0);
  if (sub === 'approve') return form('ext approve <id> [--commit <sha>] [--confirm <id> | --dry-run]', { commit: plain, confirm: plain, 'dry-run': {} }, 1);
  if (sub === 'update') return form('ext update <id> [--commit <sha>]', { commit: plain }, 1);
  if (sub === 'set') {
    if (rest.length !== 3 || !rest[0] || rest[0].startsWith('-') || !rest[1] || rest[1].startsWith('-') || !rest[2]) {
      throw new Usage('ext set <id> <key> <value>');
    }
    return { name: 'ext', args };
  }
  if (sub === 'run') {
    const usage = 'ext run <id> <command> [--commit <sha>] [--row <json>] [--input <json>] [--confirm] [--json] | ext run <id> <check> --point <point>';
    const s = scan(rest, { json: {}, confirm: {}, input: text, row: text, commit: text, point: plain }, usage, { max: 2 });
    if (s.positionals.length !== 2) throw new Usage(usage);
    // A JSON value may start with - (-5), which ext.mts reads only as --flag=value.
    return { name: 'ext', args: ['run', ...s.positionals, ...s.forwarded([], true)] };
  }
  if (sub === 'grant') return form('ext grant <id> <action> [--commit <sha>]', { commit: plain }, 2);
  if (sub === 'revoke') return form('ext revoke <id> <action>', {}, 2);
  if (sub === 'view') return form('ext view <id> <view> [--json]', { json: {} }, 2);
  if (sub === 'remove') {
    if (rest.length !== 1 || !rest[0] || rest[0].startsWith('-')) throw new Usage('ext remove <id>');
    return { name: 'ext', args };
  }
  throw new Usage('ext add <git url> [--id <id>] [--commit <sha>] [--json], ext list [--json], ext approve <id> [--commit <sha>] [--confirm <id> | --dry-run], ext update <id> [--commit <sha>], ext set <id> <key> <value>, ext grant <id> <action> [--commit <sha>], ext revoke <id> <action>, ext run <id> <command> [--commit <sha>] [--row <json>] [--input <json>] [--confirm] [--json], ext run <id> <check> --point <point>, ext view <id> <view> [--json] or ext remove <id>');
}

// The first argument after the subcommand that is no flag and no flag's value, else the first that is no flag.
const subject = (args: string[]) => args.slice(1).find((x, i, all) => !x.startsWith('-') && !all[i - 1]?.startsWith('-')) ?? args.slice(1).find((x) => !x.startsWith('-')) ?? '';

type Ext = { name: 'ext'; args: string[] };
const WRITES = ['add', 'approve', 'update', 'set', 'grant', 'revoke', 'remove'];
export default command({
  help: { order: 500, text: `  ext add <git url> [--id <id>] [--commit <sha>] [--json]
                                   fetch one commit of an extension into the user-scope store, check its cedarloom-extension.json
                                   and record it as not approved; nothing from the extension runs. With --id, one whose
                                   manifest declares another id is refused and nothing is installed
  ext list [--json]                each extension's id, version, commit, approval, source and contributions; one that ships with
                                   CedarLoom is marked built in, on or off
  ext approve <id> [--commit <sha>] [--confirm <id> | --dry-run]
                                   show what an installed extension or its fetched update holds: source, commit, contributions, what its agent
                                   plugins load and run, hidden characters and the files that changed; then approve it once its id is typed or
                                   given with --confirm, with --commit only at that commit. With --dry-run, approve nothing
  ext update <id> [--commit <sha>] fetch a new commit for an installed extension and check its manifest; an approved version stays in use
                                   until ext approve names the new one
  ext set <id> <key> <value>       validate a JSON setting value against an installed extension's settings schema and store it in the user-scope store;
                                   null removes the stored value, unless the schema takes null as a value
  ext grant <id> <action> [--commit <sha>]
                                   let the app run an action of an approved extension without asking, until the extension changes
  ext revoke <id> <action>         have the app ask before each run of that action again
  ext run <id> <command> [--commit <sha>] [--row <json>] [--input <json>] [--confirm] [--json]
                                   run a declared command or action of an approved extension from its approved commit, with a scrubbed environment, timeout, output cap and JSON Schema check (not a sandbox)
  ext run <id> <check> --point <point>
                                   run a check of an approved extension as the watcher runs it at that flow point, with the point's JSON
                                   document on standard input, and print its answer
  ext view <id> <view> [--json]    print a view's data as ext run prints it: the watcher's last refresh of a view with refresh
                                   while younger than twice its interval, else its command's output now
  ext remove <id>                  delete an extension's folder and record from the user-scope store; for one that ships with CedarLoom, only a
                                   copy installed before, keeping its settings` },
  parse: ext,
  // A signal that stops this command stops ext.mts too, which then kills the process group of the extension code it runs.
  run: (c) => forward(pluginScript('packages/extensions/src/ext.mts'), c.args, ['SIGHUP', 'SIGINT', 'SIGTERM']),
  action: (c) => (WRITES.includes(c.args[0] ?? '') && !c.args.includes('--dry-run') ? { command: `ext ${c.args[0]}`, target: subject(c.args) } : undefined),
});
