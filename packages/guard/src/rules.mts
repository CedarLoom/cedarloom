// The guard's rules, and what the guard answers for one call without running it (docs/cli/guard.md). It runs nothing of the call, reads no
// network and writes no log; the config reads the folder's origin with git, as in the hook.
// Usage: node rules.mts list [--repo <owner/repo>] [--json]
//        node rules.mts test (<command> | --path <path>) [--json]
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Refused, resolveConfig } from '@cedarloom/config/config';
import { type RuleId, type RuleProvider, RULES } from '@cedarloom/config/guard-rules';
import { hookConfig } from '@cedarloom/config/hook-config';
import { DEFAULT_AGENT } from '@cedarloom/hosts/registry';
import { escaped, printableJson } from '@cedarloom/shared/child';
import { help } from '@cedarloom/shared/help';
import { FORGES, load } from './forges.mts';
import { decide, type Decision, type GuardLoaded } from './guard-core.mts';
import { judgeOf } from './judges.mts';
import { askNothing } from './lookups.mts';
import { providerOf, textOf } from './texts.mts';

// A rule as list and test print it. match: what it matches, each entry an object whose fields must all match; a check names itself in
// words. action: what the guard does with a match now; row: the row of the actions setting that decides it. logs: what a call it reads
// and passes leaves in the watcher log. lifts: the rules an allow lifts. layer: the config layer that sets it. state: locked for a rule
// no setting may change.
type RuleRow = { id: RuleId; provider: RuleProvider; description: string; kind: 'pattern' | 'check' | 'both'; match: { check: string }[]; action: 'refuse' | 'allow'; row: string | null; reason: string; logs: string | null; lifts: RuleId[]; layer: 'default'; state: 'on' | 'locked' };
// Whether a row of the actions setting passes a session's call.
type Passes = (row: NonNullable<(typeof RULES)[RuleId]['action']>) => boolean;

// The row of a rule, whose text is loaded (forges.mts load).
function ruleRow(id: RuleId, passes: Passes): RuleRow {
  const { kind, action, locked } = RULES[id], { description, reason, match, logs } = textOf(id);
  return { id, provider: providerOf(id), description, kind, match: [{ check: match }], action: action && passes(action) ? 'allow' : 'refuse', row: action ?? null, reason, logs: logs ?? null, lifts: [], layer: 'default', state: locked ? 'locked' : 'on' };
}
/** Every rule, by default as the guard has it without a config. */
export async function ruleRows(passes: Passes = () => false): Promise<RuleRow[]> {
  await load(FORGES);
  return (Object.keys(RULES) as RuleId[]).map((id) => ruleRow(id, passes));
}
const passesIn = (loaded: GuardLoaded): Passes => (row) => !('warning' in loaded) && (row === 'ready' ? loaded.settings.ready({ repo: null, label: null }, 'critical').answer !== 'ask' : loaded.settings.passes(row, null));

// The rules that GitHub's or the remote's answer may lift, which test does not ask for, each with the outcome where it does.
const ASKS: Partial<Record<RuleId, 'passes' | 'logged'>> = { 'github-body': 'logged', 'github-ready': 'logged', 'cedarloom-ready': 'logged', 'github-removal': 'passes', 'git-push-unread': 'passes' };
// The outcome of a call. depends: refused, or as otherwise says where what asks names answers so.
type Answer = { outcome: 'passes' | 'logged' | 'refused' | 'depends'; otherwise: 'passes' | 'logged' | null; rule: RuleId | null; reason: string | null; asks: string[]; rules: RuleRow[] };

type Input = { tool: string; input: Record<string, string> };
const judged = ({ tool, input }: Input, loaded: GuardLoaded, agent: string = DEFAULT_AGENT) => decide(JSON.stringify({ tool_name: tool, cwd: process.cwd(), tool_input: input }), loaded, { argv: ['--agent', agent] });
// The decision where every answer that test did not ask for lifts its rule, and the rules lifted; null where something else refuses the call
// too. asks: the questions so far, to which each judging adds its own.
async function lifted(call: Input, loaded: GuardLoaded, first: Decision, asks: string[]): Promise<{ then: Decision; rules: RuleId[] } | null> {
  const open = new Set<string>(), rules: RuleId[] = [];
  let then = first;
  for (let asked = 0; then.refused; ) {
    const { rule } = then.refused, row = RULES[rule].action;
    if (!ASKS[rule] || !row || open.has(row) || asks.length === asked) return null;
    // Where the ready row asks at every class, no answer of GitHub's passes the label.
    if (row === 'ready' && ('warning' in loaded || loaded.settings.ready({}, 'routine').level === 'always')) return null;
    rules.push(rule);
    if ('warning' in loaded) break;
    asked = asks.length;
    open.add(row);
    const { passes, ready } = loaded.settings;
    then = await judged(call, { ...loaded, settings: { ...loaded.settings, passes: (action, thing) => open.has(action) || passes(action, thing), ready: (thing, risk) => (open.has('ready') ? { ...ready(thing, risk), answer: 'allow' } : ready(thing, risk)) } });
  }
  return { then, rules };
}
// Each rule a judge finds in the calls, whatever the settings pass.
function matched({ calls, line }: Decision): RuleId[] {
  // A call whose judging failed is refused as guard-error.
  try { return line === null ? [] : calls.flatMap((words) => judgeOf(words)?.(words.slice(1), line, false) ?? []); } catch { return []; }
}

// What the hook answers for one tool call, by the hook's own decision, with every question to GitHub or a remote left unasked.
async function answer(call: Input, loaded: GuardLoaded): Promise<Answer> {
  const asks = askNothing(), passes = passesIn(loaded);
  let found = await judged(call, loaded);
  const { removals, edited, readied } = found, matching = new Set(matched(found));
  let otherwise: Answer['otherwise'] = null;
  if (found.refused) {
    const lift = await lifted(call, loaded, found, asks);
    if (lift && [...matching].every((id) => { const row = RULES[id].action; return lift.rules.includes(id) || (row && passes(row)); })) {
      const { then, rules } = lift;
      otherwise = rules.some((id) => ASKS[id] === 'logged') || then.edited.length + then.readied.length || (then.removals.length && passes('removals')) ? 'logged' : 'passes';
    }
  } else {
    // A listed dispatch passes only where the hook of the agent names the folder of the call.
    const other = await judged(call, loaded, 'another');
    if (other.refused) { found = other; otherwise = 'passes'; asks.push('whether the hook of the agent names the folder of the call, as those of Claude Code and OpenCode do'); }
  }
  const { refused } = found;
  if (refused) matching.add(refused.rule);
  return {
    outcome: otherwise ? 'depends' : refused ? 'refused' : removals.length + edited.length + readied.length ? 'logged' : 'passes',
    otherwise,
    rule: refused?.rule ?? null,
    reason: refused && `${refused.text} [${refused.rule}]`,
    asks: otherwise ? asks : [],
    rules: [...matching].map((id) => ruleRow(id, passes)),
  };
}
// A write of a host's settings file is judged by its text: one that names no text shows whether some write is refused, and one that changes
// nothing whether every write is.
async function writeAnswer(path: string, loaded: GuardLoaded): Promise<Answer> {
  const found = await answer({ tool: 'Write', input: { file_path: path } }, loaded);
  if (found.rule !== 'guard-switch') return found;
  const same = await answer({ tool: 'Edit', input: { file_path: path, old_string: '', new_string: '' } }, loaded);
  return same.rule ? found : { ...found, outcome: 'depends', otherwise: 'passes', asks: ['whether the new text turns the hooks or the plugin off'] };
}

const say = (text: string): void => { process.stdout.write(`${text}\n`); };

async function main([verb, ...rest]: string[]): Promise<void> {
  const { values, positionals } = parseArgs({ args: rest, allowPositionals: true, options: { json: { type: 'boolean' }, repo: { type: 'string' }, path: { type: 'string' } } });
  const loaded = await hookConfig('guard', '.', process.env);
  let on = 'warning' in loaded || loaded.settings.features.guard;
  if (verb === 'list' && !positionals.length && values.path === undefined) {
    if (values.repo !== undefined) on = resolveConfig({ project: null, repo: values.repo, env: process.env }).features.guard;
    const rules = await ruleRows(passesIn(loaded));
    if (values.json) return say(printableJson({ on, locked: false, repo: values.repo ?? null, rules }, 2));
    say(`the guard is ${on ? 'on' : 'off'} and not locked on this machine`);
    for (const r of rules) say(`${r.id.padEnd(26)}${`${r.action}${r.row ? ` (actions.${r.row})` : r.state === 'locked' ? ' (locked)' : ''}`.padEnd(30)}${r.match.map((m) => m.check).join('; ')}${r.logs ? `. Logged: ${r.logs}` : ''}`);
    return;
  }
  const [command] = positionals;
  if (verb !== 'test' || values.repo !== undefined || positionals.length > 1 || (command === undefined) === (values.path === undefined)) throw new Refused('usage: rules.mts list | test, see --help');
  const none: Answer = { outcome: 'passes', otherwise: null, rule: null, reason: null, asks: [], rules: [] };
  const found = !on ? none : command === undefined ? await writeAnswer(values.path!, loaded) : await answer({ tool: 'Bash', input: { command } }, loaded);
  if (values.json) return say(printableJson({ on, locked: false, ...found }, 2));
  if (!on) return say('passes: the guard is off');
  say(found.outcome === 'depends' ? `depends: refused, or ${found.otherwise} by what this did not ask: ${escaped(found.asks.join('; '))}` : found.outcome);
  if (found.reason) say(escaped(found.reason));
  for (const r of found.rules) say(`${r.id === found.rule ? '*' : '-'} ${r.id}: ${r.action}${r.row ? ` (actions.${r.row})` : ''}, ${r.state}, layer ${r.layer}: ${r.description}`);
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  try { await main(process.argv.slice(2)); } catch (error) {
    if (!(error instanceof Refused) && !(error instanceof TypeError && 'code' in error)) throw error;
    console.error(`guard: ${error.message.split('\n').map((l) => escaped(l)).join('\n')}`);
    process.exitCode = 1;
  }
}
