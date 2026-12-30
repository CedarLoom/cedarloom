// What each rule of the guard says, and the refusal it gives. A forge's texts stand in its guard module, which only a command that reaches the forge loads.
import { shown } from '@cedarloom/config/guard-names';
import type { Pattern } from '@cedarloom/config/guard-patterns';
import { type OwnId, PROVIDER_RULES, type RuleId, type RuleProvider, type RuleText, type RuleTexts } from '@cedarloom/config/guard-rules';
import { escaped } from '@cedarloom/shared/child';
import { TEXTS as cedarloom } from './cedarloom.mts';
import { type Forge, forge } from './forges.mts';
import { TEXTS as git } from './git.mts';
import { PATTERNS, TEXTS as github } from './github.mts';
import type { OwnHit } from './own-rules.mts';

const general: RuleTexts<'general'> = {
  'shell-budget': { description: 'a command too long or nested too deep for it to read', reason: "Split it into shorter commands, or quote a here-document's delimiter (<<'EOF') where its body needs no expansion.", match: 'A command past the limit of length or nesting the guard reads', examples: { refused: ['echo $(echo $(echo $(echo $(echo $(echo $(echo $(echo $(echo a))))))))'], passes: ['echo $(git rev-parse HEAD)'] } },
  'shell-unread': { description: 'a call whose program, command, options or request the shell supplies in a form the guard cannot read', reason: 'Write the program, its command and each option literally, as quoted words: no unquoted $ or backtick, xargs, find -exec, parallel, gh alias or curl or wget config file. A quoted "$value" passes as an option\'s value or in a read (view, list).', match: 'A program, a command, an option or a request the shell fills in, or one read from a config file', examples: { refused: ['gh pr "$VERB" 5'], passes: ['gh pr view "$NUMBER"'] } },
  'api-path-unread': { description: 'a write to an API path the shell fills in, which the guard cannot read', reason: 'Write the path and method literally, without a shell variable or a backtick; a $ the path itself holds, such as Azure DevOps workitems/$Bug, as %24.', match: "A write to a tracker's API whose method or path the shell fills in", examples: { refused: ['gh api -X POST "repos/o/r/$ROUTE"'], passes: ['gh api "repos/o/r/$ROUTE"'] } },
  'graphql-unread': { description: 'a GraphQL query from a file or stdin, which the guard cannot read', reason: 'The owner does this themselves.', match: 'A GraphQL query from a file or stdin, or one the shell fills in', examples: { refused: ['gh api graphql -F query=@query.graphql'], passes: ["gh api graphql -f query='{ viewer { login } }'"] } },
  'comment-unmarked': { description: "an agent's comment without the line that marks it as one", reason: 'End the text with an empty line and the line `<!-- cedarloom: agent -->`, and post it from a file named by its absolute path (gh: `--body-file <path>`). Only a comment the user dictated goes without the line: put `CEDARLOOM_DICTATED=1` before the command, and the watcher takes it for their own words.', match: 'A comment, a note or a review text on a watched repository without the agent line', examples: { refused: ['gh issue comment 5 -R o/r --body "Done."'], passes: ["gh issue comment 5 -R o/r --body $'Done.\\n\\n<!-- cedarloom: agent -->'"], when: 'CedarLoom watches o/r' } },
  'outside-line': { description: "an edit of an issue's text without the line that marks it as another service's", reason: 'The text holds the line `<!-- cedarloom: outside -->`, so it starts no work until the owner read it. Keep the line in the new text and write that text so the guard can read it, such as in a file named by its absolute path (gh: `--body-file <path>`). Only the owner removes the line, on the page of the issue.', match: "An edit of a GitHub issue's text that holds the line `<!-- cedarloom: outside -->`, where the new text lacks the line or cannot be read, and such a `cedarloom issue edit` on any tracker", examples: { refused: ['gh issue edit 7 -R o/r --body "New text"'], passes: ["gh issue edit 7 -R o/r --body $'New text\\n\\n<!-- cedarloom: outside -->'"], when: 'issue 7 holds the line' } },
  'guard-error': { description: 'a call it could not check', reason: 'The refusal names the error.', match: 'A call whose check failed or that names neither a command nor a file, or any call while the guard cannot run', examples: { refused: [], passes: ['git status'] } },
  'guard-files': { description: 'a write of a file only the owner writes (the user config, the compiled code of the hooks, or a file of the lock on the guard), or a command that writes and names one', reason: 'Ask the owner: they change the config with `cedarloom config set` or `cedarloom model set` in a terminal, or in the app, and the lock by the steps `cedarloom guard lock` prints.', match: "A write of the user config, of the hooks' compiled code or of the lock's files, and a command that writes and names one, also through a link or a folder above it", examples: { refused: ['rm ~/.config/cedarloom/cedarloom.json', 'find ~/.config/cedarloom -delete', { path: '~/.config/cedarloom/cedarloom.json', text: '{}' }], passes: ['cat ~/.config/cedarloom/cedarloom.json', 'find ~/Downloads -name .DS_Store -delete', { path: '~/.config/other/settings.json', text: '{}' }] } },
  'guard-switch': { description: "a change that turns CedarLoom's hooks or plugin off, a worker's change of a settings file's env, or a shell write of a host's settings file, which the guard cannot read", reason: 'The owner does this in a terminal of their own. Change any other setting of that file with the file edit tool, and start an agent with its own settings and home folder.', match: "A change of a host's hook or plugin switch, cedarloom uninstall, a write of the installed plugin, and an agent started with other settings", examples: { refused: ['claude plugin disable cedarloom', { path: '.claude/settings.json', text: '{ "disableAllHooks": true }' }], passes: ['claude plugin list', { path: '.claude/settings.json', text: '{ "theme": "dark" }' }], when: 'the settings file is new' } },
  'guard-path': { description: "a `PATH` in the `env` of Claude Code's settings, which chooses the `gh` and `git` the guard asks", reason: 'The owner can make this change themselves.', match: "A new or changed `PATH` in the `env` of Claude Code's settings, the user's or a project's", examples: { refused: [{ path: '.claude/settings.json', text: '{ "env": { "PATH": "/tmp/bin" } }' }], passes: [{ path: '.claude/settings.json', text: '{ "env": { "GOPATH": "/tmp/go" } }' }], when: 'the settings file is new' } },
  'guard-shell': { description: "a change of zsh's start file `.zshenv`, which runs before the guard's hook in Codex, or of one in a folder the guard cannot tell", reason: 'The owner can make this change themselves. Write out the path of a `.zshenv` in another folder.', match: 'A write, a move or a removal of `.zshenv` or its compiled `.zshenv.zwc` in the home folder, the folder `ZDOTDIR` names or one the shell fills in', examples: { refused: ['echo "export A=1" >> ~/.zshenv'], passes: ['echo "export A=1" >> ~/.zshrc'] } },
  'owner-files': { description: "a write of a file only the owner writes (the watcher's overrides.json, caps.json, unsandboxed.json, host.json or retries.json, a file of the user's flow templates or scorers, a rules file, or a file of the extension store, whose approvals and grants the owner writes)", reason: 'Ask the owner.', match: "A write of the watcher's overrides.json, caps.json, unsandboxed.json, host.json or retries.json, the user's flow templates or scorers, a rules file or the extension store", examples: { refused: ['rm ~/.local/state/cedarloom/watcher/overrides.json'], passes: ['cat ~/.local/state/cedarloom/watcher/overrides.json'] } },
  'mcp-unclassified': { description: 'a call of an MCP tool the guard does not know', reason: 'Use a tool the guard knows, or ask the owner to name what this one does under guard.tools in the user config.', match: 'A call of an MCP tool that no table names and whose name and inputs show no command, no file it writes and no read. As it ships, the rule lets the call pass and the action log names the tool', examples: { refused: [{ tool: 'mcp__notes__sync', input: { id: 5 } }], passes: [{ tool: 'mcp__notes__list_notes', input: { folder: 'inbox' } }], when: 'the rule is set to refuse' } },
};
const OWN: Partial<Record<RuleProvider, Record<string, RuleText>>> = { general, git, cedarloom, github };
export const providerOf = (id: RuleId) => (Object.keys(PROVIDER_RULES) as RuleProvider[]).find((name) => id in PROVIDER_RULES[name])!;
/** What a rule says; a forge's needs its module loaded (forges.mts load). */
export function textOf(id: RuleId): RuleText {
  const provider = providerOf(id);
  const texts: Record<string, RuleText> = OWN[provider] ?? forge(provider as Forge).TEXTS;
  return texts[id]!;
}
/** The patterns a rule holds as data, none for one that is code; a forge's needs its module loaded. */
export function patternsOf(id: RuleId): Pattern[] {
  const provider = providerOf(id);
  const tables: Partial<Record<string, Pattern[]>> = provider === 'github' ? PATTERNS : provider in OWN ? {} : forge(provider as Forge).PATTERNS;
  return tables[id] ?? [];
}

// what: what the call is, as the refusal and a question name it; none where the guard could not check the call. calls: those it names, the one in what first.
// origin: the layer that gives an own rule, which tells two of one id apart.
export type Refused<Id = RuleId> = { rule: Id; text: string; what?: string; calls?: string[][]; origin?: OwnHit['rule']['origin'] };
/** The refusal of a rule, for the call (its words) or the command (a text) where one is named. said: what it says where it differs from the rule's own text. more: the other calls it holds for. */
export function refuse(rule: RuleId, named?: string | string[], said: Pick<RuleText, 'description' | 'reason'> = textOf(rule), more: string[][] = []): Refused {
  const calls = Array.isArray(named) ? { calls: [named, ...more] } : {}, call = Array.isArray(named) ? named.join(' ') : named;
  const what = `${said.description}${call === undefined ? '' : `: \`${shown(call).slice(0, 120)}\``}`;
  return { rule, what, text: `CedarLoom guard refused ${what}. ${said.reason}`, ...calls };
}
/**
 * The refusal of an own rule and, as asks, its question. The words of a project config are the repository's and stand as its quotes: never as the owner's.
 * stopped: why a rule that asks refuses this call, null where it refuses each.
 */
export function refuseOwn({ rule: { id, origin, description, reason, layer }, calls, filled }: OwnHit, stopped: string | null): Refused<OwnId> & { asks: string } {
  const [call] = calls, named = call ? `\`${shown(call.join(' ')).slice(0, 120)}\`` : '', repository = layer === 'project';
  const what = repository ? `${named || 'a call'} by a rule of this repository's cedarloom.json, in the repository's words, not the owner's: ${JSON.stringify(description)}` : `${description}${named && `: ${named}`}`;
  const says = `${repository ? 'The repository' : 'The owner'} says: ${repository ? JSON.stringify(reason) : `"${reason}"`}`;
  const more = `${filled ? ' The shell fills in a part of this call, which counts as a match: write it literally, or quote a value.' : ''}${stopped ? ` The rule is set to ask, but ${stopped}.` : ''}`;
  return { rule: id, origin, what, text: `CedarLoom guard refused ${what}. ${says}${more}`, asks: `It asks before ${escaped(what)}. ${says} [${id}]`, calls };
}
