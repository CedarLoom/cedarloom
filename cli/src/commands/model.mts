// cedarloom model: the model overrides the owner set.
import { entryOf } from '@cedarloom/watcher/queue';
import { scan, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { watcher } from '../plugin.mts';
import { table } from '../table.mts';
import { wake } from '../wake.mts';

// The owner's model overrides (the plugin's packages/watcher/src/overrides.mts): set and clear go through the watcher's model command, which checks
// them against the issue's risk class and writes overrides.json under its lock, then wake the watcher.
type Overrides = { overrides: Record<string, { from: 'cli' | 'app'; at: string; until?: string; texts: string[] }>; grades: Record<string, unknown>; cleared?: boolean };
function model({ verb, issue, texts, app, json, expect, until }: Model) {
  if (verb === 'choices') {
    const choices = watcher<{ risk: string; choices: string[]; steps: string[]; grades: unknown; efforts: unknown }>('model', 'choices', issue);
    return console.log(json ? JSON.stringify(choices, null, 2) : `${issue} (${choices.risk}): ${choices.choices.join(' ') || 'none'}`);
  }
  const guard = expect === undefined ? [] : ['--expect', expect];
  const { overrides, grades, cleared } = watcher<Overrides>('model', ...(verb === 'list' ? ['list'] : verb === 'set' ? ['set', issue, app ? 'app' : 'cli', ...texts, ...guard, ...(until === undefined ? [] : ['--until', until])] : ['clear', issue, ...guard]));
  if (json) console.log(JSON.stringify({ overrides, grades }, null, 2));
  else if (verb !== 'list') console.log(verb === 'set' ? `model override of ${issue}: ${texts.join(' ')}` : cleared ? `model override of ${issue}: cleared` : `no model override of ${issue}`);
  else if (!Object.keys(overrides).length) console.log('no model overrides');
  else console.log(table(['ISSUE', 'OVERRIDE', 'FROM', 'SET', 'UNTIL'], Object.entries(overrides).map(([k, o]) => [k, o.texts.join(' '), o.from, o.at, o.until ?? '']), 0));
  if (verb !== 'list') wake(json ? console.error : console.log);
}

// An ISO date or time, as --until takes it.
const ISO_TIME = /^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:\d{2})?)?$/;
// model's arguments: [--json], choices <issue>, set <issue> <text>... or clear <issue>, each with --json once, set also with --app
// once, the app's own call.
function modelArgs(argv: string[]): Model {
  const usage = 'model [--json] | model choices <owner/repo#n | KEY-n> [--json] | model set <owner/repo#n | KEY-n> <model:[<step>:]<target> | effort:[<step>:]<effort> | vendor:[<step>:]<agent>>... [--app] [--expect <time | none>] [--until <time>] [--json] | model clear <owner/repo#n | KEY-n> [--expect <time | none>] [--json]';
  const s = scan(argv, { expect: { value: 'text' }, until: { value: 'text' }, app: {}, json: {} }, usage, { max: Infinity });
  const words = s.positionals, json = s.has('json'), app = s.has('app'), expect = s.one('expect'), until = s.one('until');
  if (until !== undefined && (!ISO_TIME.test(until) || !(Date.parse(until) > Date.now()))) throw new Usage(usage);
  const [verb, issue = '', ...texts] = words;
  if (verb === undefined && !app) return { name: 'model', verb: 'list', issue, texts, app, json };
  if (!(verb === 'set' ? texts.length > 0 : (verb === 'clear' || verb === 'choices') && !texts.length && !app)) throw new Usage(usage);
  if (expect !== undefined && verb !== 'set' && verb !== 'clear') throw new Usage(usage);
  if (until !== undefined && verb !== 'set') throw new Usage(usage);
  if (!entryOf(issue)) throw new Usage(`not an issue as owner/repo#number or KEY-number: ${issue || '(none)'}`);
  return { name: 'model', verb: verb === 'set' ? 'set' : verb === 'clear' ? 'clear' : 'choices', issue, texts, app, json, ...(expect === undefined ? {} : { expect }), ...(until === undefined ? {} : { until }) };
}

type Model = { name: 'model'; verb: 'list' | 'choices' | 'set' | 'clear'; issue: string; texts: string[]; app: boolean; json: boolean; expect?: string; until?: string };
export default command({
  help: { order: 470, text: `  model [--json]                   the model overrides you set, each task's, with where and when you set it
  model set <issue> <text>... [--app] [--expect <time|none>] [--until <time>] [--json]
                                   run issue on another model, effort or vendor: model:[<step>:]<target>, effort:[<step>:]<effort>,
                                   vendor:[<step>:]<agent>, as the cl:model, cl:effort and cl:vendor labels name them; refused
                                   below the floor of the issue's risk class; --until ends the override at that time, which the
                                   watcher then clears and logs
  model clear <issue> [--expect <time|none>] [--json]
                                   drop an issue's override; its labels count again; --expect refuses it where the override changed since
  model choices <issue> [--json]   the issue's risk class and the steps of its flow and each model:<grade>, effort:<effort> and vendor:<agent>, of the task or a step, it allows` },
  parse: modelArgs,
  run: model,
  action: (c) => (c.verb === 'set' || c.verb === 'clear' ? { command: `model ${c.verb}`, target: c.issue } : undefined),
});
