// The guard's judge of the cedarloom command and of its host call script (call.mts).
import { ownerSetting } from '@cedarloom/config/settings-guard';
import { optionValues, ownerLabel, readyLabel, riskLabelIn } from '@cedarloom/config/guard-calls';
import { CALL_WRITE, CLI_EXT_APPROVE, CLI_MERGE, CLI_MODEL, CLI_SETTINGS, CONFIG_EDIT, FILLED, held, LABEL, READY } from '@cedarloom/config/guard-names';
import { OPERATIONS } from '@cedarloom/providers/call';
import { backlogCategory } from './backlog.mts';
import { filled } from './unwrap.mts';

// The category of a cedarloom call, or null: cedarloom merge merges pull requests (merge on | off writes the config) and gate approve |
// reject records the owner's decision on one; backlog apply is judged by its plan (backlog.mts); cedarloom model set | clear sets or clears a task's model override (the CLI's and the watcher script's alike), and only its list and choices read;
// cedarloom ext approve approves outside extension code, ext grant lets the app run an action without asking and ext run --confirm runs
// one without a grant (always the owner's step, so is an ext run whose words the shell fills in); issue edit and issue split cannot set owner-only labels.
// config set of an owner setting or a key above one outside the project scope, ext set, merge on, watch add, resume and cap widen what CedarLoom
// does without the owner or what it spends; merge off, watch remove and pause only narrow it. Any other config set, and a trigger's
// enable, disable or remove, outside the project scope is a config edit, which actions.configEdits passes.
export function cliCategory(args: string[], _command: string, allow: boolean) {
  if (args[0] === 'merge' && !['on', 'off'].includes(args[1] ?? '')) return CLI_MERGE;
  if (args[0] === 'gate' && (['approve', 'reject'].includes(args[1] ?? '') || filled(args[1] ?? ''))) return CLI_MERGE;
  if (args[0] === 'backlog' && args[1] === 'apply') return backlogCategory(args.slice(2), allow);
  if ((args[0] === 'merge' && args[1] === 'on') || (args[0] === 'watch' && args[1] === 'add') || args[0] === 'resume' || args[0] === 'cap') return CLI_SETTINGS;
  // A command or a merge or watch subcommand the shell fills in may be any of them.
  if ((args[0] ?? '').includes(FILLED) || (['merge', 'watch', 'config'].includes(args[0] ?? '') && (args[1] ?? '').includes(FILLED))) return CLI_SETTINGS;
  const edit = (args[0] === 'config' && args[1] === 'set') || (args[0] === 'triggers' && ['enable', 'disable', 'remove'].includes(args[1] ?? ''));
  if (edit && !['--help', '-h'].includes(args.slice(2).join(' '))) {
    const [scope, key = ''] = scoped(args.slice(2));
    // A scope or key the shell fills in may name any scope or setting.
    if (scope?.includes(FILLED) || key.includes(FILLED)) return CLI_SETTINGS;
    if (args[0] === 'config' && scope !== 'project' && ownerSetting(key.split('.'))) return CLI_SETTINGS;
    if (scope !== 'project' && held(CONFIG_EDIT, args[0] === 'config' ? key : undefined)) return CONFIG_EDIT;
  }
  // A user template names commands the watcher runs on this machine: only the owner saves or deletes one (project is save's default).
  if (args[0] === 'flow' && (args[1] === 'save' || args[1] === 'delete' || (args[1] ?? '').includes(FILLED))) {
    // Every --scope counts, as a parser may take any of them (Node's the last).
    const rest = args.slice(2);
    const scopes = rest.flatMap((a, i) => (a === '--scope' ? [rest[i + 1]] : a.startsWith('--scope=') ? [a.slice('--scope='.length)] : []));
    if (scopes.some((scope) => scope === undefined || scope === 'user' || scope.includes(FILLED))) return CLI_SETTINGS;
  }
  if (args[0] === 'model' && !['choices', 'list'].includes(args.slice(1).find((a) => a !== '--json') ?? 'list')) return CLI_MODEL;
  if (args[0] === 'ext' && args[1] === 'set') return CLI_SETTINGS;
  if (args[0] === 'ext' && (args[1] === 'approve' || args[1] === 'grant' || (args[1] === 'run' && args.slice(2).some((a) => a === '--confirm' || filled(a))) || filled(args[1] ?? ''))) return CLI_EXT_APPROVE;
  // cedarloom ready adds the ready label, as issue edit --add-label and issue split --label may.
  if (args[0] === 'ready' && !['--help', '-h'].includes(args[1] ?? '')) return READY;
  if (args[0] === 'issue' && (args[1] === 'edit' || args[1] === 'split')) {
    const flag = args[1] === 'edit' ? 'add-label' : 'label';
    const labels = optionValues(args.slice(2), '', flag).flatMap((v) => v.split(/[;,]/));
    if (ownerLabel(labels)) return LABEL;
    if (args[1] === 'edit' && riskLabelIn(optionValues(args.slice(2), '', 'remove-label'))) return LABEL;
    if (readyLabel(labels)) return READY;
  }
  return null;
}
// The scope of a config write's words (--scope <s> or --scope=<s>, else user), the first other than project where several are given
// (node's parseArgs takes the last), and its first word besides.
function scoped(rest: string[]): [string | undefined, string | undefined] {
  const at = rest.flatMap((a, i) => (a === '--scope' || a.startsWith('--scope=') ? [i] : []));
  const scopes = at.map((i) => (rest[i] === '--scope' ? rest[i + 1] : rest[i]?.slice('--scope='.length)));
  const scope = scopes.length ? scopes.find((s) => s !== 'project') ?? 'project' : 'user';
  return [scope, rest.filter((_, i) => !at.some((j) => i === j || (rest[j] === '--scope' && i === j + 1)))[0]];
}
// The category of a call.mts call, or null: its writes merge, label and file from stdin; its reads change nothing.
export const callCategory = ([capability = '', operation = '']: string[]) =>
  (capability === 'repository' || capability === 'issues') && (OPERATIONS[capability].writes as readonly string[]).includes(operation) ? CALL_WRITE : null;
