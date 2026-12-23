// cedarloom attention: the owner's marks on the entries that ask for them.
import { ENTRY_ID } from '@cedarloom/watcher/attention-marks';
import { scan, Usage } from '../arguments.mts';
import { attentionMarks } from '../attention-marks.mts';
import { command } from '../command.mts';
import { watcher } from '../plugin.mts';
import { table } from '../table.mts';

// The owner's attention marks, or an edit of them through the plugin's packages/watcher/src/cedarloom.mts: the JSON, or a row per mark or the edit.
function attention({ verb, ids, json }: Attention) {
  const marks = verb === 'list' ? attentionMarks() : watcher<{ marks: ReturnType<typeof attentionMarks> }>('attention', verb, ...ids).marks;
  if (json) return console.log(JSON.stringify({ marks }, null, 2));
  if (verb !== 'list') return console.log(`${verb === 'restore' ? 'restored' : `marked ${verb === 'seen' ? 'seen' : 'resolved'}`}: ${ids.join(', ')}`);
  if (!marks.length) return console.log('no attention marks');
  console.log(table(['ID', 'STATE', 'SET'], marks.map((m) => [m.id, m.state, m.at]), 0));
}

// attention's arguments: list [--json], or seen, resolve or restore, then one or more entry ids and --json once.
function attentionArgs([verb = '', ...rest]: string[]): Attention {
  const usage = 'attention list [--json] | attention seen|resolve|restore <id>... [--json]';
  const s = scan(rest, { json: {} }, usage, { max: Infinity }), json = s.has('json'), ids = s.positionals;
  if (verb === 'list' && !ids.length) return { name: 'attention', verb, ids, json };
  if (!(verb === 'seen' || verb === 'resolve' || verb === 'restore') || !ids.length) throw new Usage(usage);
  const bad = ids.find((id) => !ENTRY_ID.test(id));
  if (bad !== undefined) throw new Usage(`not an attention entry id: ${bad}`);
  return { name: 'attention', verb, ids, json };
}

type Attention = { name: 'attention'; verb: 'list' | 'seen' | 'resolve' | 'restore'; ids: string[]; json: boolean };
export default command({
  help: { order: 480, text: `  attention list [--json]          your seen and resolved marks on the entries that ask for you, each with when you set it
  attention seen|resolve|restore <id>... [--json]
                                   mark entries seen (off Home, the bell and badges), resolved (out of their list too) or new again` },
  parse: attentionArgs,
  run: attention,
  action: (c) => (c.verb === 'list' ? undefined : { command: `attention ${c.verb}`, target: c.ids.join(' ') }),
});
