// cedarloom ext: installs, approves and runs extensions.
import { scan, type Spec, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { forward } from '../forward.mts';
import { pluginScript } from '../plugin.mts';

// ext's arguments: add <git url | catalog id> [--id <id>] [--commit <sha>] [--json], list [--json] [--catalog],
// approve <id> [--commit <sha>] [--yes | --confirm <id>], update <id> [--commit <sha>], set <id> <key> <value>, grant <id> <action>, revoke <id> <action>, run <id> <command> [--row <json>] [--input <json>] [--confirm] [--json], view <id> <view>
// [--json], remove <id>.
// ext.mts checks the URL, commit, catalog, command, setting, row, input and id values.
function ext(args: string[]): Ext {
  const [sub, ...rest] = args;
  const plain = { value: 'plain' } as const, text = { value: 'any' } as const;
  // The usage of sub's form; rest holds its flags and exactly names positionals.
  const form = (usage: string, spec: Spec, names: number, refused?: (s: ReturnType<typeof scan>) => boolean) => {
    const s = scan(rest, spec, usage, { max: names });
    if (s.positionals.length !== names || refused?.(s)) throw new Usage(usage);
    return { name: 'ext', args } as const;
  };
  if (sub === 'add') return form('ext add <git url | catalog id> [--id <id>] [--commit <sha>] [--json]', { id: plain, commit: plain, json: {} }, 1);
  if (sub === 'list') return form('ext list [--json] [--catalog]', { json: {}, catalog: {} }, 0);
  if (sub === 'approve') return form('ext approve <id> [--commit <sha>] [--yes | --confirm <id>]', { commit: plain, yes: {}, confirm: plain }, 1, (s) => s.has('yes') && s.has('confirm'));
  if (sub === 'update') return form('ext update <id> [--commit <sha>]', { commit: plain }, 1);
  if (sub === 'set') {
    if (rest.length !== 3 || !rest[0] || rest[0].startsWith('-') || !rest[1] || rest[1].startsWith('-') || !rest[2]) {
      throw new Usage('ext set <id> <key> <value>');
    }
    return { name: 'ext', args };
  }
  if (sub === 'run') {
    const usage = 'ext run <id> <command> [--commit <sha>] [--row <json>] [--input <json>] [--confirm] [--json]';
    const s = scan(rest, { json: {}, confirm: {}, input: text, row: text, commit: text }, usage, { max: 2 });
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
  throw new Usage('ext add <git url | catalog id> [--id <id>] [--commit <sha>] [--json], ext list [--json] [--catalog], ext approve <id> [--commit <sha>] [--yes | --confirm <id>], ext update <id> [--commit <sha>], ext set <id> <key> <value>, ext grant <id> <action> [--commit <sha>], ext revoke <id> <action>, ext run <id> <command> [--commit <sha>] [--row <json>] [--input <json>] [--confirm] [--json], ext view <id> <view> [--json] or ext remove <id>');
}

// The first argument after the subcommand that is no flag and no flag's value, else the first that is no flag.
const subject = (args: string[]) => args.slice(1).find((x, i, all) => !x.startsWith('-') && !all[i - 1]?.startsWith('-')) ?? args.slice(1).find((x) => !x.startsWith('-')) ?? '';

type Ext = { name: 'ext'; args: string[] };
const WRITES = ['add', 'approve', 'update', 'set', 'grant', 'revoke', 'remove'];
export default command({
  help: { order: 500, text: `  ext add <git url | catalog id> [--id <id>] [--commit <sha>] [--json]
                                   fetch one commit of an extension into the user-scope store, check its cedarloom-extension.json
                                   and record it as not approved; nothing from the extension runs. With --id, one whose
                                   manifest declares another id is refused and nothing is installed
  ext list [--json] [--catalog]    each installed extension's id, version, commit, approval, catalog status, source and contributions,
                                   or the approved catalog with --catalog
  ext approve <id> [--commit <sha>] [--yes | --confirm <id>]
                                   show an installed extension's source, commit, catalog status and contributions, then approve it,
                                   with --commit only while it is installed at that commit
                                   (--yes only for an exact catalog match; unlisted or different commits require typing the id or --confirm <id>)
  ext update <id> [--commit <sha>] fetch a new commit for an installed extension, check its manifest and reset approval when changed
  ext set <id> <key> <value>       validate a JSON setting value against an installed extension's settings schema and store it in the user-scope store
  ext grant <id> <action> [--commit <sha>]
                                   let the app run an action of an approved extension without asking, until the extension changes
  ext revoke <id> <action>         have the app ask before each run of that action again
  ext run <id> <command> [--commit <sha>] [--row <json>] [--input <json>] [--confirm] [--json]
                                   run a declared command or action of an approved extension from its approved commit, with a scrubbed environment, timeout, output cap and JSON Schema check (not a sandbox)
  ext view <id> <view> [--json]    print a view's data as ext run prints it: the watcher's last refresh of a view with refresh
                                   while younger than twice its interval, else its command's output now
  ext remove <id>                  delete an extension's folder and record from the user-scope store` },
  parse: ext,
  // A signal that stops this command stops ext.mts too, which then kills the process group of the extension code it runs.
  run: (c) => forward(pluginScript('packages/extensions/src/ext.mts'), c.args, ['SIGHUP', 'SIGINT', 'SIGTERM']),
  action: (c) => (WRITES.includes(c.args[0] ?? '') ? { command: `ext ${c.args[0]}`, target: subject(c.args) } : undefined),
});
