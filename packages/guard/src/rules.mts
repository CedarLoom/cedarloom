// The guard's rules, and what the guard answers for one call without running it (docs/cli/guard.md). It runs nothing of the call, reads no
// network and writes no log; list counts what the action log holds; the config reads the folder's origin with git, as in the hook.
// Usage: node rules.mts list [--repo <owner/repo> | --owner <login>] [--json]
//        node rules.mts test (<command> | - | --path <path> | --tool mcp__<server>__<tool> (<input JSON> | -)) [--json]; - reads the command or
//          the input from stdin
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { buffer } from 'node:stream/consumers';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Refused, resolveConfig } from '@cedarloom/config/config';
import { everyHeld } from '@cedarloom/config/guard-names';
import type { Pattern } from '@cedarloom/config/guard-patterns';
import { type GuardRules, type GuardTool, isOwn, type OwnExample, type OwnId, type OwnMatch, type OwnRule, type RuleAction, type RuleExample, ruleHolds, type RuleId, type RuleProvider, RULES, shippedAnswer } from '@cedarloom/config/guard-rules';
import { hookConfig } from '@cedarloom/config/hook-config';
import { removalOkFor } from '@cedarloom/config/hook-settings';
import { LOCK_FOLDER } from '@cedarloom/hosts/host';
import { DEFAULT_AGENT, HOSTS } from '@cedarloom/hosts/registry';
import { escaped, printableJson } from '@cedarloom/shared/child';
import { help } from '@cedarloom/shared/help';
import { RISKS } from '@cedarloom/shared/ranks';
import { refusals } from './action-log.mts';
import { FORGES, load } from './forges.mts';
import { decide, type Decision, type GuardLoaded } from './guard-core.mts';
import { judgeOf } from './judges.mts';
import { LOCK_STATES, locksOn, lockStates } from './lock.mts';
import { askNothing } from './lookups.mts';
import { isMcp, readMcp } from './mcp-tools.mts';
import { home } from './owner-files.mts';
import { type OwnCall, ownHits } from './own-rules.mts';
import { patternsOf, providerOf, textOf } from './texts.mts';

// A rule as list and test print it. match: what it matches, in words (check) and by each pattern it holds as data, whose fields must
// all match. action: what the guard does with a match now; ships: what it does while no setting says so; row: the row of the actions setting that decides it. reason: what a refusal
// tells the session, the owner's own where they set one. logs: what a call it reads and passes leaves in the watcher log. lifts: the rules an allow
// lifts. layer: the config layer that decides its action, lock for the locked settings. state: off for a rule guard.rules switches off, whose match passes, changed for one
// whose action or reason it changes, locked for one no setting may change. examples: calls it refuses and calls it lets pass; when: what must hold for them, or null.
// origin: the layer that gives an own rule, null for a rule built in.
// An own rule (guard.rules.custom-<name>) has the provider own; its description and reason are the repository's words where its layer is project, else the owner's.
type RuleRow = { id: RuleId | OwnId; provider: RuleProvider | 'own'; description: string; kind: 'pattern' | 'check' | 'both'; match: [{ check: string }, ...(Pattern | OwnMatch)[]]; action: RuleAction; ships: RuleAction; row: string | null; reason: string; logs: string | null; lifts: RuleId[]; origin: Layer | 'lock' | null; layer: Layer | 'lock'; state: 'on' | 'off' | 'changed' | 'locked'; examples: { refused: RuleExample[]; passes: RuleExample[]; when: string | null } };
/** An example in one line. */
export const exampleText = (example: RuleExample) => (typeof example === 'string' ? example : 'tool' in example ? `${example.tool} ${JSON.stringify(example.input)}` : `write ${example.text && `${example.text} to `}${example.path}`);
// Whether a row of the actions setting passes a session's call, and the layer that decides that.
type Layer = Extract<GuardLoaded, { settings: unknown }>['settings']['actionLayers']['ready'];
type Decided = (row: NonNullable<(typeof RULES)[RuleId]['action']>) => { passes: boolean; layer: Layer };
const DEFAULT = { passes: false, layer: 'default' } as const;

// The row of a rule, whose text is loaded (forges.mts load). rules: what guard.rules sets.
function ruleRow(id: RuleId, decided: Decided, rules: GuardRules): RuleRow {
  const { kind, action: row, locked } = RULES[id], holds = ruleHolds(rules, id), off = holds.answer === 'off', by = row && !off ? decided(row) : null;
  const { description, reason, match, logs, examples: { refused, passes: passing, when } } = textOf(id);
  const action = holds.answer === 'off' || by?.passes ? 'allow' : holds.answer, state = locked ? 'locked' : off ? 'off' : holds.answer !== shippedAnswer(id) || holds.reason !== null ? 'changed' : 'on';
  return { id, provider: providerOf(id), description, kind, match: [{ check: match }, ...patternsOf(id)], action, ships: shippedAnswer(id), row: row ?? null, reason: holds.reason ?? reason, logs: logs ?? null, lifts: [], origin: null, layer: by?.layer ?? holds.layer, state, examples: { refused, passes: passing, when: [row && `autonomy.actions.${row} asks`, when].filter(Boolean).join(', and ') || null } };
}
// The row of an own rule. An example that writes a file names no text.
function ownRow({ id, enabled, action, origin, layer, description, reason, match, examples }: OwnRule): RuleRow {
  const shown = (list: OwnExample[]) => list.map((example) => (typeof example === 'string' ? example : { path: example.path, text: '' }));
  return { id, provider: 'own', description, kind: 'pattern', match: [{ check: 'A call that fits one of these entries, in every field the entry names' }, ...match], action: enabled ? action : 'allow', ships: 'refuse', row: null, reason, logs: null, lifts: [], origin, layer, state: enabled ? 'on' : 'off', examples: { refused: shown(examples.refused), passes: shown(examples.passes), when: null } };
}
/** Every rule, by default as the guard has it without a config, and the own rules. */
export async function ruleRows(decided: Decided = () => DEFAULT, rules: GuardRules = {}, own: OwnRule[] = []): Promise<RuleRow[]> {
  await load(FORGES);
  return [...(Object.keys(RULES) as RuleId[]).map((id) => ruleRow(id, decided, rules)), ...own.map(ownRow)];
}
const decidedIn = (loaded: GuardLoaded): Decided => (row) => ('warning' in loaded ? DEFAULT : {
  passes: row === 'ready' ? loaded.settings.ready({ repo: null, label: null }, 'critical').answer !== 'ask' : loaded.settings.passes(row, null),
  layer: loaded.settings.actionLayers[row],
});
const rulesIn = (loaded: GuardLoaded): { rules: GuardRules; own: OwnRule[] } => ('warning' in loaded ? { rules: {}, own: [] } : loaded.settings);

// The outcome of a call. depends: refused, or as otherwise says where what asks names answers so.
type Outcome = 'passes' | 'logged' | 'refused';
// rules: those the call meets, the one that decides first.
type Answer = { outcome: Outcome | 'depends'; otherwise: Outcome | null; rule: RuleId | OwnId | null; reason: string | null; asks: string[]; rules: RuleRow[] };
type Input = { tool: string; input: Record<string, unknown> };
const outcomeOf = ({ refused, removals, edited, readied }: Decision): Outcome => (refused ? 'refused' : removals.length + edited.length + readied.length ? 'logged' : 'passes');

// The answer to a question that lifts most: the issue has the consent label, is of the mildest class and has the text of any other, and the remote lacks the tag.
// shortcut: no other label, so an autonomy.actions.ready list by label may count as unmet; read its globs once an owner needs the exact answer.
const bestAnswer = (loaded: GuardLoaded) => (what: string) => {
  const repo = / -R (\S+)/.exec(what)?.[1];
  if (!what.startsWith('gh ')) throw Object.assign(new Error('no such tag'), { status: 2 });
  const risks = 'warning' in loaded ? [] : (loaded.settings.owners?.risk ?? []).slice(0, 1).map((prefix) => `${prefix}:${RISKS[0]}`);
  const consent = repo ? removalOkFor(repo) : null;
  return JSON.stringify({ labels: [...risks, ...(consent === null ? [] : [consent])].map((name) => ({ name })), title: 'x', body: 'x' });
};
// The hooks that answer apart. Copilot CLI's shell keeps its folder between calls, as its adapter tells the guard, and its hook names no folder of
// the call, so what one of the other agents is refused, it is too.
const HOOKS = [{ agent: DEFAULT_AGENT, kept: '' }, { agent: 'copilot', kept: 'kept' }];
// What a question of the guard hangs on, which its answer lifts.
const WHO_ANSWERS = 'your answer in the permission prompt, which only Claude Code shows, in its default or acceptEdits mode, outside a worker and while you are not away: any other session is refused';
const WHICH_AGENT = "which agent runs it: the shell of Copilot CLI keeps its folder between calls, and only the hooks of Claude Code and OpenCode name the folder of a call";

// What the hook answers for one tool call, by the hook's own decision: once with every question to GitHub or a remote left unanswered, which refuses
// what it may lift, and where that refuses, once with the best answer to each. A question of a rule that asks is one of them.
async function answer({ tool, input }: Input, loaded: GuardLoaded): Promise<Answer> {
  const decidedBy = decidedIn(loaded), { rules, own } = rulesIn(loaded);
  const judged = ({ agent, kept }: (typeof HOOKS)[number], asked = false, everyRule = false) => {
    // The check of a push reads the environment of the process.
    process.env['CEDARLOOM_SHELL_FOLDER'] = kept;
    return decide(JSON.stringify({ tool_name: tool, cwd: process.cwd(), tool_input: input }), loaded, { argv: ['--agent', agent], everyRule, asked });
  };
  askNothing();
  // What refuses the call with every rule as it ships, so a rule that is off is named where it would.
  const strict = Object.keys(rules).length ? (await judged(HOOKS[0]!, false, true)).met : [];
  const asks = askNothing();
  const worst: Decision[] = [], best: Decision[] = [], matching = new Set<RuleId | OwnId>(strict.map(({ rule }) => rule));
  for (const hook of HOOKS) {
    const decided = await judged(hook);
    worst.push(decided);
    for (const id of [...matched(decided), ...decided.met.map(({ rule }) => rule)]) matching.add(id);
  }
  const more = askNothing(bestAnswer(loaded));
  for (const [i, hook] of HOOKS.entries()) best.push(worst[i]!.refused ? await judged(hook, true) : worst[i]!);
  const lifted = best.find((d) => !d.refused);
  for (const { met } of best) for (const { rule } of met) matching.add(rule);
  // Where no answer lifts the refusal, the rule that refuses the call whatever the answers are.
  const decided = lifted ? worst.find((d) => d.refused) ?? lifted : best[0]!;
  const { refused } = decided, otherwise = refused && lifted ? outcomeOf(lifted) : null;
  if (refused) matching.add(refused.rule);
  const met = [...[...matching].flatMap((id) => (isOwn(id) ? [] : [ruleRow(id, decidedBy, rules)])), ...matchedOwn(own, tool, input, 'warning' in loaded ? [] : loaded.settings.tools).map(ownRow)];
  const decides = ({ id, origin }: RuleRow) => id === refused?.rule && origin === (refused.origin ?? null);
  return {
    outcome: otherwise ? 'depends' : outcomeOf(decided),
    otherwise,
    rule: refused?.rule ?? null,
    reason: refused && `${refused.text} [${refused.rule}]`,
    asks: otherwise ? [...new Set([...asks, ...more, ...(lifted?.question ? [WHO_ANSWERS] : []), ...([worst, best].some((all) => new Set(all.map((d) => !d.refused)).size > 1) ? [WHICH_AGENT] : [])])] : [],
    rules: [...met.filter(decides), ...met.filter((row) => !decides(row))],
  };
}
// Each own rule that matches, one that is off too, also where a rule of the guard refuses the call.
function matchedOwn(own: OwnRule[], tool: string, input: Input['input'], tools: GuardTool[]): OwnRule[] {
  // A call too long to read is refused as shell-budget, and one of an MCP tool the guard cannot check as guard-error.
  try {
    const { command, folder, paths } = isMcp(tool) ? readMcp(tool, input, tools) : { command: input['command'] as string | undefined, folder: undefined, paths: typeof input['file_path'] === 'string' ? [input['file_path']] : [] };
    const calls: OwnCall[] = [...(command === undefined ? [] : [{ command }]), ...(paths.length ? [{ paths }] : [])];
    return [...new Set(calls.flatMap((call) => ownHits(own, call, folder?.replace(/^~(?=\/|$)/, home(process.env)) ?? process.cwd(), process.env).map(({ rule }) => rule)))];
  } catch { return []; }
}
// Each rule a judge finds in the calls, whatever the settings pass: with the rules switched off, which else hide one that holds, and without.
function matched({ calls, line }: Decision): RuleId[] {
  const found = () => calls.flatMap((words) => judgeOf(words)?.(words.slice(1), line!, false) ?? []);
  // A call whose judging failed is refused as guard-error.
  try { return line === null ? [] : [...everyHeld(found), ...found()]; } catch { return []; }
}
// A write of a host's settings file is judged by its text: one that names no text shows whether some write is refused, and one that changes
// nothing whether every write is.
async function writeAnswer(path: string, loaded: GuardLoaded): Promise<Answer> {
  const found = await answer({ tool: 'Write', input: { file_path: path } }, loaded);
  if (found.rule !== 'guard-switch') return found;
  const same = await answer({ tool: 'Edit', input: { file_path: path, old_string: '', new_string: '' } }, loaded);
  return same.rule ? found : { ...found, outcome: 'depends', otherwise: 'passes', asks: ["whether the new text turns the hooks or the plugin off, or sets a PATH in Claude Code's settings"] };
}

// The input of an MCP tool as its JSON text gives it.
function inputOf(text: string): Input['input'] {
  let input: unknown;
  try { input = JSON.parse(text); } catch { /* none */ }
  if (input === null || typeof input !== 'object' || Array.isArray(input)) throw new Refused("the tool's input must be a JSON object, as '{\"path\": \"notes.md\"}'");
  return input as Input['input'];
}

const layerText = (layer: RuleRow['layer']) => (layer === 'lock' ? join(LOCK_FOLDER, 'guard.json') : `${layer} config`);
// Whose words an own rule's are.
const whose = ({ layer }: Pick<RuleRow, 'layer'>) => (layer === 'project' ? "the repository's" : "the owner's");
// Its text, the repository's in quotes, so none of it reads as the guard's.
const words = ({ layer }: Pick<RuleRow, 'layer'>, text: string) => (layer === 'project' ? JSON.stringify(text) : text);
// What a rule matches, of an own rule's entries the fields alone and no comment key, and a reason that is not the guard's own, as list prints them.
function said({ id, match: [{ check }, ...entries], description, reason, logs, layer }: RuleRow): string {
  if (!isOwn(id)) return `${check}${logs ? `. Logged: ${logs}` : ''}${reason === textOf(id).reason ? '' : `\n    the owner's reason: ${escaped(reason)}`}`;
  return `${whose({ layer })} rule: ${words({ layer }, description)}${entries.map((entry) => `\n    matches: ${(['command', 'option', 'path'] as const).flatMap((field) => { const glob = (entry as OwnMatch)[field]; return glob === undefined ? [] : [`${field} ${words({ layer }, glob)}`]; }).join(', ')}`).join('')}\n    ${whose({ layer })} reason: ${words({ layer }, escaped(reason))}`;
}
const say = (text: string): void => { process.stdout.write(`${text}\n`); };

async function main([verb, ...rest]: string[]): Promise<void> {
  const { values, positionals } = parseArgs({ args: rest, allowPositionals: true, options: { json: { type: 'boolean' }, repo: { type: 'string' }, owner: { type: 'string' }, path: { type: 'string' }, tool: { type: 'string' } } });
  const loaded = await hookConfig('guard', '.', process.env);
  // What of the config is not read; hookConfig prints its own.
  const warnings = 'warning' in loaded ? [loaded.warning] : loaded.settings.leftOut;
  if (!values.json && !('warning' in loaded)) for (const w of warnings) console.error(`warning: ${escaped(w)}`);
  const lock = lockStates(), locked = locksOn(lock);
  // Whether the hook of a lock with a fault still runs is not known, so neither answer is claimed.
  const unsure = lock.some(({ state }) => state === 'faulty') ? '; the lock has a fault and may still refuse' : '';
  let on = locked || 'warning' in loaded || loaded.settings.features.guard;
  if (verb === 'list' && !positionals.length && values.path === undefined && values.tool === undefined) {
    // No section of the user config can name the repository *, so an owner's repositories share what this reads.
    const repo = values.repo ?? (values.owner === undefined ? undefined : `${values.owner}/*`);
    // Beside a lock a refused user config leaves the locked rules; the own rules of every layer hold there too.
    const named = repo === undefined || (locked && warnings.length) ? undefined : resolveConfig({ project: null, repo, env: process.env });
    if (named && !locked) on = named.features.guard;
    const { since, problem, of } = refusals();
    // A refused project config of this folder says nothing of an owner, but may be that of the repository asked about.
    const set = named && (values.repo === undefined || !warnings.length) ? named.guard : rulesIn(loaded);
    const rules = (await ruleRows(decidedIn(loaded), set.rules, set.own)).map((r) => ({ ...r, refusals: of(r.id) }));
    if (values.json) return say(printableJson({ on, locked, lock, repo: values.repo ?? null, warnings, refusals: { since, problem }, rules }, 2));
    say(`the guard is ${on ? 'on' : `off${unsure}`}; ${lock.map(({ agent, state, problems }) => `${HOSTS[agent].name}: ${LOCK_STATES[state]}${problems.length ? ` (${problems.join('; ')})` : ''}`).join(', ')}`);
    if (problem) say(`refusals of the last seven days: not known, ${problem}`);
    for (const r of rules) say(`${r.id.padEnd(26)}${`${r.state === 'off' ? 'off' : r.action}${r.state === 'locked' ? ' (locked)' : r.row && r.state !== 'off' ? ` (autonomy.actions.${r.row})` : r.action === 'refuse' && r.provider !== 'own' ? '' : ` (${layerText(r.layer)})`}`.padEnd(39)}${said(r)}${(['refused', 'passes'] as const).map((k) => r.examples[k].map((e) => `\n    ${k}: ${escaped(exampleText(e))}`).join('')).join('')}${r.examples.when ? `\n    when: ${r.examples.when}` : ''}${r.refusals ? `\n    refused in the last seven days: ${r.refusals.count}${r.refusals.examples.map(({ at, commands }) => `\n      ${escaped(at)} ${escaped(commands.join('; '))}`).join('')}` : ''}`);
    return;
  }
  const [command] = positionals;
  if (verb !== 'test' || values.repo !== undefined || values.owner !== undefined || positionals.length > 1 || (command === undefined) === (values.path === undefined) || (values.tool !== undefined && (command === undefined || !isMcp(values.tool)))) throw new Refused('usage: rules.mts list | test, see --help');
  const text = command === '-' ? (await buffer(process.stdin)).toString() : command;
  const none: Answer = { outcome: 'passes', otherwise: null, rule: null, reason: null, asks: [], rules: [] };
  const found = !on ? none : command === undefined ? await writeAnswer(values.path!, loaded) : await answer(values.tool === undefined ? { tool: 'Bash', input: { command: text } } : { tool: values.tool, input: inputOf(text!) }, loaded);
  if (values.json) return say(printableJson({ on, locked, ...found }, 2));
  if (!on) return say(`passes: the guard is off${unsure}`);
  say(found.outcome === 'depends' ? `depends: refused, or ${found.otherwise} by what this did not ask: ${escaped(found.asks.join('; '))}` : found.outcome === 'refused' ? found.outcome : `${found.outcome}${unsure}`);
  if (found.reason) say(escaped(found.reason));
  for (const [i, r] of found.rules.entries()) say(`${i === 0 && r.id === found.rule ? '*' : '-'} ${r.id}: ${r.action}${r.state !== 'off' && r.row ? ` (autonomy.actions.${r.row})` : ''}, ${r.state}, layer ${r.layer === 'lock' ? layerText(r.layer) : r.layer}: ${r.provider === 'own' ? `${whose(r)} rule: ${words(r, r.description)}` : r.description}`);
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  try { await main(process.argv.slice(2)); } catch (error) {
    if (!(error instanceof Refused) && !(error instanceof TypeError && 'code' in error)) throw error;
    console.error(`guard: ${error.message.split('\n').map((l) => escaped(l)).join('\n')}`);
    process.exitCode = 1;
  }
}
