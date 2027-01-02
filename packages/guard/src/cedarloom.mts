// The guard's judge of the cedarloom command and of its host call script (call.mts).
import { guardSetting, ownerSetting } from '@cedarloom/config/settings-guard';
import { optionValues, ownerLabel, readyLabel, riskLabelIn } from '@cedarloom/config/guard-calls';
import { FILLED, held } from '@cedarloom/config/guard-names';
import { OPERATIONS } from '@cedarloom/providers/call';
import { applies, backlogCategory } from './backlog.mts';
import { OTHER_CONFIG } from './host-switches.mts';
import { filled } from './unwrap.mts';
import { type RuleTexts, SHARED } from '@cedarloom/config/guard-rules';

const SETTINGS = 'Ask the owner: give them that command in full, to run in a terminal in the same folder, or they change it in the app. A project config change (`--scope project`) goes in a pull request.';
// What follows the ext run call to make in place of a direct run.
export const OWNER_GRANTS = 'Where that refuses an action without a grant, ask the owner: they run it with --confirm, or grant it with `cedarloom ext grant <id> <action>`.';
// What each rule says, by its id (packages/guard/src/texts.mts).
export const TEXTS: RuleTexts<'cedarloom'> = {
  'cedarloom-merge': { description: "cedarloom merge or a cedarloom gate decision, the owner's merge or approval of a pull request or answer to a ticket's plan", reason: 'The owner runs `cedarloom merge` or `cedarloom gate` in a terminal, or decides in the app: tell them which pull requests and plans wait for it.', match: "cedarloom merge of a pull request, and cedarloom gate approve and reject, of a ticket's plan too", examples: { refused: ['cedarloom merge'], passes: ['cedarloom merge off o/r'] } },
  'guard-settings': { description: "a change of the owner's settings (cedarloom config set of guard, features.guard or a key above one, or cedarloom config import, which change the guard itself)", reason: SETTINGS, match: 'cedarloom config set of guard, features.guard or a key above one outside the project scope, cedarloom config import, and a call whose key, scope or command the shell, xargs, find -exec or parallel fills in, which may name one', examples: { refused: ['cedarloom config set features.guard false'], passes: ['cedarloom config show'] } },
  'cedarloom-app': { description: "a way for a session to change the owner's settings through the app", reason: 'The owner changes settings in the app: tell them what to change. To look at the app, start it with `cedarloom-app --no-open` alone: an app that a session starts only reads.', match: "A start of the app outside the session's environment, a write to the app's API and a read of its one-time link", examples: { refused: ['curl -X POST http://127.0.0.1:4000/api/settings -H "x-cedarloom-csrf: x"', 'sudo cedarloom-app'], passes: ['cedarloom-app --no-open', 'curl http://127.0.0.1:4000/api/config'] } },
  'cedarloom-owner-settings': { description: "a change of the owner's settings (cedarloom config set of an owner setting, ext set, merge on, config migrate, update --migrate-config, watch or hooks add or remove, watch restore, chat connect or disconnect, mode other than off, cap, setup --yes or --apply, flow save or delete of a user template, or scorer new, copy, edit or reset)", reason: SETTINGS, match: 'cedarloom config set of an owner setting outside the project scope, ext set, merge on, config migrate, update --migrate-config, watch and hooks add and remove, watch restore, chat connect and disconnect, mode but to off, cap, setup with --yes or --apply, flow save and delete of a user template, and scorer new, copy, edit and reset', examples: { refused: ['cedarloom watch add o/r', 'cedarloom update --migrate-config'], passes: ['cedarloom mode o/r off', 'cedarloom update'] } },
  'cedarloom-config-edit': { description: 'a change of a user or local config setting (cedarloom config set, with --scope host this machine\'s limits, or triggers enable, disable or remove, outside the project scope)', reason: 'Give the owner the `cedarloom config set` command to run, or put a project setting in a pull request (`--scope project`); the owner sets autonomy.actions.configEdits to notify or allow in the user config to let sessions write it.', match: 'cedarloom config set of any other setting, and triggers enable, disable and remove, outside the project scope', examples: { refused: ['cedarloom config set models.light standard'], passes: ['cedarloom config set --scope project models.light standard'] } },
  'cedarloom-model': { description: "cedarloom model, the owner's model override of a task, which may raise its spend", reason: 'The owner sets a model override with `cedarloom model set` or in the app: tell them which task needs which model and why.', match: 'cedarloom model, but its list and choices', examples: { refused: ['cedarloom model set o/r#5 model:frontier'], passes: ['cedarloom model'] } },
  'cedarloom-tell': { description: "cedarloom tell or a handback with a summary, the user's note to a worker", reason: 'The user sends a worker a note with `cedarloom tell <owner/repo#n> "<note>"` or in the app: tell them which task needs which note and why. A handback without --summary passes.', match: 'cedarloom tell, and cedarloom handback with --summary or with words the shell fills in', examples: { refused: ['cedarloom tell o/r#5 "use the old parser"', 'cedarloom handback o/r#5 --summary done'], passes: ['cedarloom handback o/r#5'] } },
  'cedarloom-retry': { description: "cedarloom retry, the user's restart of a failed ticket or of a pull request whose follow-ups stopped", reason: 'The user retries with `cedarloom retry <owner/repo#n>` or in the app: tell them which task needs it and why.', match: 'cedarloom retry', examples: { refused: ['cedarloom retry o/r#5'], passes: ['cedarloom retry --help'] } },
  'cedarloom-try': { description: "cedarloom try, which runs a pull request's code as the user, outside any sandbox", reason: 'The user runs `cedarloom try <owner/repo#n>` in a terminal: tell them which pull request to try and what to look at.', match: 'cedarloom try', examples: { refused: ['cedarloom try o/r#5'], passes: ['cedarloom try --help'] } },
  'cedarloom-ext-approve': { description: "cedarloom ext approve, ext grant or ext run --confirm, the owner's approval of outside extension code or of running an extension's action without asking", reason: 'The owner runs `cedarloom ext approve <id>`, `cedarloom ext grant <id> <action>` or `cedarloom ext run <id> <action> --confirm` themselves after reviewing the extension.', match: 'cedarloom ext approve, ext grant and ext run --confirm', examples: { refused: ['cedarloom ext approve acme'], passes: ['cedarloom ext list'] } },
  'cedarloom-ext-run': { description: 'a direct run of a file of an extension, which skips the approval or switch and the grant `cedarloom ext run` checks', reason: `Run its command or action with \`cedarloom ext run <id> <action>\`; \`cedarloom ext list\` names them. ${OWNER_GRANTS}`, match: 'A program or a script in the folder of an installed or built-in extension, run by its path, also from that folder, through an interpreter or through a link', examples: { refused: ['~/.local/state/cedarloom/extensions/acme/bin/sync.mjs'], passes: ['cedarloom ext run acme sync'], when: 'the extension acme is installed' } },
  'agent-sign-in': { description: "a start of an agent's sign-in, which changes the account every session and worker runs on", reason: 'The owner signs in on the Accounts page of the app or in a terminal of their own: tell them which agent needs it.', match: "cedarloom sign-in, and an agent CLI's own sign-in command, such as claude auth login and codex login", examples: { refused: ['cedarloom sign-in claude --confirm', 'claude auth login', 'codex login'], passes: ['cedarloom accounts', 'claude auth status', 'codex login status'] } },
  'cedarloom-ready': { ...SHARED.ready, description: 'an addition of the ready label or to the queue, which starts work on an issue', match: 'cedarloom ready, queue add, and issue edit, issue split and backlog apply that add the ready label', examples: { refused: ['cedarloom ready o/r#5', 'cedarloom queue add o/r#5'], passes: ['cedarloom ready-check issue.md', 'cedarloom queue remove o/r#5'] } },
  'cedarloom-owner-label': { ...SHARED.ownerLabel, match: "cedarloom issue edit, issue split and backlog apply that add an owner's label or remove a risk label", examples: { refused: ['cedarloom issue edit o/r#5 --add-label cl:uncapped'], passes: ['cedarloom issue edit o/r#5 --add-label bug'] } },
  'cedarloom-host-call': { description: "a write through the cedarloom command's packages/providers/src/call.mts, which merges, labels or files what the guard cannot read", reason: "Make the call with the host's own CLI, which the guard reads, or leave it to the owner.", match: "A writing operation of the cedarloom command's host call script", examples: { refused: ['node packages/providers/src/call.mts issues addLabel < calls.json'], passes: ['node packages/providers/src/call.mts issues view < calls.json'] } },
  'cedarloom-plan-unread': { description: 'cedarloom backlog apply of a plan the guard cannot read', reason: 'Write the plan in a call of its own, then apply it in the next, alone and by its literal absolute path.', match: 'cedarloom backlog apply --apply of a plan that is missing, or that the same command may change', examples: { refused: ['cedarloom backlog apply --plan missing.json --apply'], passes: ['cedarloom backlog apply --plan missing.json'] } },
};

// A command, or a command and its subcommand, with a help flag as its last word: the CLI prints usage and runs nothing.
const asksHelp = (args: string[]) => (args.length === 2 || args.length === 3) && ['--help', '-h'].includes(args.at(-1)!) && args.slice(0, -1).every((word) => /^[a-z][a-z-]*$/.test(word));
// The rule of a cedarloom call, or null: cedarloom merge merges pull requests (merge on | off writes the config) and gate approve |
// reject records the owner's decision on one or answers a ticket's plan; backlog apply is judged by its plan (backlog.mts); cedarloom model set | clear sets or clears a task's model override (the CLI's and the watcher script's alike), and only its list and choices read; cedarloom tell, and handback with a summary, write into a worker's brief as the user; cedarloom retry starts work past a stop; cedarloom try runs a pull request's code outside any sandbox; cedarloom uninstall takes the guard out of every agent;
// cedarloom ext approve approves outside extension code, ext grant lets the app run an action without asking and ext run --confirm runs
// one without a grant (always the owner's step, so is an ext run whose words the shell fills in); issue edit and issue split cannot set owner-only labels.
// config set of an owner setting or a key above one, and enable, disable or remove of a trigger that is one, outside the project scope, ext set, merge on, config migrate and update --migrate-config, which end a refusal that holds every merge, watch add, remove and restore, hooks add and remove, which let a sender file tickets or end it, chat connect and disconnect, which name who answers by message, mode maintain and active, and cap widen what CedarLoom
// does without the owner or what it spends: a removed entry takes the rows it asks by with it. merge off and mode off only narrow it. Any other config set, and a trigger's
// enable, disable or remove, outside the project scope is a config edit, which autonomy.actions.configEdits passes. setup --yes and --apply write a repos entry
// and owner settings in one go, without a question; --plan, and setup without a terminal, write none of them.
export function cliCategory(args: string[], command: string, allow: boolean) {
  if (asksHelp(args)) return null;
  if (args[0] === 'uninstall' && held('guard-switch')) return 'guard-switch';
  if (args[0] === 'merge' && !['on', 'off'].includes(args[1] ?? '') && held('cedarloom-merge')) return 'cedarloom-merge';
  if (args[0] === 'gate' && (['approve', 'reject'].includes(args[1] ?? '') || filled(args[1] ?? '')) && held('cedarloom-merge')) return 'cedarloom-merge';
  if (args[0] === 'backlog' && args[1] === 'apply') return backlogCategory(args.slice(2), allow);
  if (((args[0] === 'merge' && args[1] === 'on') || (args[0] === 'config' && args[1] === 'migrate') || (args[0] === 'update' && args.slice(1).some((a) => a === '--migrate-config' || filled(a))) || (['watch', 'hooks'].includes(args[0] ?? '') && ['add', 'remove', 'restore'].includes(args[1] ?? '')) || args[0] === 'chat' || (args[0] === 'mode' && args[2] !== 'off') || args[0] === 'cap') && held('cedarloom-owner-settings')) return 'cedarloom-owner-settings';
  // ${name} is $name here, no brace expansion.
  if (args[0] === 'setup' && (args.includes('--yes') || applies(args.slice(1).map((a) => a.replace(/\$\{(\w+)\}/g, '$$$1')))) && held('cedarloom-owner-settings')) return 'cedarloom-owner-settings';
  // A command or a subcommand the shell fills in may be any of them, a config set of the guard's own settings too.
  if (((args[0] ?? '').includes(FILLED) || (args[0] === 'config' && (args[1] ?? '').includes(FILLED))) && held('guard-settings')) return 'guard-settings';
  if (['hooks', 'merge', 'watch', 'triggers'].includes(args[0] ?? '') && (args[1] ?? '').includes(FILLED) && held('cedarloom-owner-settings')) return 'cedarloom-owner-settings';
  // Its file may hold a guard rule, a label or a level, and only the user says yes to it.
  if (args[0] === 'config' && args[1] === 'import' && held('guard-settings')) return 'guard-settings';
  const edit = (args[0] === 'config' && args[1] === 'set') || (args[0] === 'triggers' && (['enable', 'disable', 'remove'].includes(args[1] ?? '') || (args[1] ?? '').includes(FILLED)));
  if (edit && !['--help', '-h'].includes(args.slice(2).join(' '))) {
    const [named, key = ''] = scoped(args.slice(2));
    // Under another config folder the CLI cannot tell a repository's cedarloom.json from the user config.
    const scope = named === 'project' && OTHER_CONFIG.test(command) ? 'user' : named;
    const guards = args[0] === 'config' && (key === '' || mayGuard(key));
    // A scope or key the shell fills in may name any scope or setting.
    const unread = scope?.includes(FILLED) || key.includes(FILLED);
    // A trigger's command writes its entry, flow.triggers.<name>.
    if (unread || (scope !== 'project' && ownerSetting([...(scope === 'owner' || scope === 'local' ? ['owners', '*'] : []), ...(args[0] === 'config' ? key.split('.') : ['flow', 'triggers', key])]))) {
      if (guards && held('guard-settings')) return 'guard-settings';
      if (held('cedarloom-owner-settings')) return 'cedarloom-owner-settings';
    }
    if (scope !== 'project' && held('cedarloom-config-edit', args[0] === 'config' && !unread ? key : undefined)) return 'cedarloom-config-edit';
  }
  // A user template names commands the watcher runs on this machine: only the owner saves or deletes one (project is save's default).
  if (args[0] === 'flow' && (args[1] === 'save' || args[1] === 'delete' || (args[1] ?? '').includes(FILLED))) {
    // Every --scope counts, as a parser may take any of them (Node's the last).
    const rest = args.slice(2);
    const scopes = rest.flatMap((a, i) => (a === '--scope' ? [rest[i + 1]] : a.startsWith('--scope=') ? [a.slice('--scope='.length)] : []));
    if (scopes.some((scope) => scope === undefined || scope === 'user' || scope.includes(FILLED)) && held('cedarloom-owner-settings')) return 'cedarloom-owner-settings';
  }
  // A user's scorer joins what the watcher grades with, and may name a command it runs on this machine.
  if (args[0] === 'scorer') {
    // The words up to the subcommand, the first that is no option nor the value of --count.
    const at = args.findIndex((a, i) => i > 0 && !a.startsWith('-') && args[i - 1] !== '--count' && args[i - 1] !== '--repo' && args[i - 1] !== '--rubric');
    const words = args.slice(1, at < 0 ? args.length : at + 1);
    if ((['new', 'copy', 'edit', 'reset'].includes(words.at(-1) ?? '') || words.some(filled)) && held('cedarloom-owner-settings')) return 'cedarloom-owner-settings';
  }
  if (args[0] === 'model' && !['choices', 'list'].includes(args.slice(1).find((a) => a !== '--json') ?? 'list') && held('cedarloom-model')) return 'cedarloom-model';
  // Both reach the next worker's brief as the user's own words (packages/watcher/src/records/notes.mts), so no worker writes one.
  if ((args[0] === 'tell' || (args[0] === 'handback' && args.slice(1).some((a) => a.startsWith('--summary') || filled(a)))) && held('cedarloom-tell')) return 'cedarloom-tell';
  if (args[0] === 'retry' && held('cedarloom-retry')) return 'cedarloom-retry';
  if (args[0] === 'try' && held('cedarloom-try')) return 'cedarloom-try';
  if (args[0] === 'ext' && args[1] === 'set' && held('cedarloom-owner-settings')) return 'cedarloom-owner-settings';
  if (args[0] === 'ext' && (args[1] === 'approve' || args[1] === 'grant' || (args[1] === 'run' && args.slice(2).some((a) => a === '--confirm' || filled(a))) || filled(args[1] ?? '')) && held('cedarloom-ext-approve')) return 'cedarloom-ext-approve';
  // A subcommand the shell fills in may be set too.
  if (args[0] === 'ext' && filled(args[1] ?? '') && held('cedarloom-owner-settings')) return 'cedarloom-owner-settings';
  if (args[0] === 'sign-in' && held('agent-sign-in')) return 'agent-sign-in';
  // cedarloom ready adds the ready label, as issue edit --add-label and issue split --label may.
  if (args[0] === 'ready' && !['--help', '-h'].includes(args[1] ?? '') && held('cedarloom-ready')) return 'cedarloom-ready';
  // An issue in the queue starts without the label.
  if (args[0] === 'queue' && (args[1] === 'add' || filled(args[1] ?? '')) && held('cedarloom-ready')) return 'cedarloom-ready';
  if (args[0] === 'issue' && (args[1] === 'edit' || args[1] === 'split')) {
    const flag = args[1] === 'edit' ? 'add-label' : 'label';
    const labels = optionValues(args.slice(2), '', flag).flatMap((v) => v.split(/[;,]/));
    if (ownerLabel(labels) && held('cedarloom-owner-label')) return 'cedarloom-owner-label';
    if (args[1] === 'edit' && riskLabelIn(optionValues(args.slice(2), '', 'remove-label')) && held('cedarloom-owner-label')) return 'cedarloom-owner-label';
    if (readyLabel(labels) && held('cedarloom-ready')) return 'cedarloom-ready';
  }
  return null;
}
// Whether config set of key changes the guard's own settings, or may: a part the shell fills in stands for any, below a section too.
const mayGuard = (key: string) => (key.includes(FILLED) && /^(?:$|[^.]*[$`\0]|(?:guard|features|repos|owners)(?:\.|$))/.test(key)) || guardSetting(key.split('.'));
// The scope of a config write's words (--scope <s> or --scope=<s>, else user), the first other than project where several are given
// (node's parseArgs takes the last), and its first word besides that is no flag.
function scoped(rest: string[]): [string | undefined, string | undefined] {
  const at = rest.flatMap((a, i) => (a === '--scope' || a.startsWith('--scope=') ? [i] : []));
  const scopes = at.map((i) => (rest[i] === '--scope' ? rest[i + 1] : rest[i]?.slice('--scope='.length)));
  const scope = scopes.length ? scopes.find((s) => s !== 'project') ?? 'project' : 'user';
  return [scope, rest.filter((a, i) => !a.startsWith('-') && !at.some((j) => i === j || (rest[j] === '--scope' && i === j + 1)))[0]];
}
// The rule of a call.mts call, or null: its writes merge, label and file from stdin; its reads change nothing.
export const callCategory = ([capability = '', operation = '']: string[]) =>
  (capability === 'repository' || capability === 'issues') && (OPERATIONS[capability].writes as readonly string[]).includes(operation) && held('cedarloom-host-call') ? 'cedarloom-host-call' : null;
