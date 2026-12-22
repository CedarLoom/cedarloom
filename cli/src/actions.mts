// The actions the cedarloom command records: after each write command, one line for the plugin's packages/watcher/src/history.mts to append to
// actions.jsonl (cli/README.md#cedarloom-history---json---since-time---repo-ownerrepo). A config write holds its key and the values
// before and after, which a secret key or a URL with a path never shows.
import type { Command, Doc } from './command.mts';
import { isObject } from './command.mts';
import { run } from './process.mts';
import { pluginScript } from './plugin.mts';

export type ConfigChange = { scope: string; key: string; before: unknown; after: unknown; redacted: boolean; repo: string | null };

// The shallowest path where after differs from before: where both hold an object, the first key that differs below it.
function changedPath(before: unknown, after: unknown, path: string[] = []): string[] {
  if (!isObject(before) || !isObject(after)) return path;
  const key = [...new Set([...Object.keys(before), ...Object.keys(after)])].find((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]));
  return key === undefined ? path : changedPath(before[key], after[key], [...path, key]);
}
const at = (doc: unknown, path: string[]): unknown => path.reduce<unknown>((v, k) => (isObject(v) ? v[k] : undefined), doc);
const SECRET_KEY = /token|secret|key|password|credential|webhook|topic|url/i;
// Whether v names a secret by its key or holds a URL with a path, as a webhook's or an ntfy topic's.
const secretive = (v: unknown): boolean => typeof v === 'string' ? /[a-z][a-z\d+.-]*:\/\/[^/\s?]+[/?]\S|\b(?:bearer|basic) \S{8,}|authorization|:\/\/[^/\s]*@/i.test(v)
  : Array.isArray(v) ? v.some(secretive) : isObject(v) && Object.entries(v).some(([k, x]) => SECRET_KEY.test(k) || secretive(x));

// What a write changed in the config file of scope. key: the path of a config set as typed; else the first value that differs.
// section: the owner's or repository's section the scope writes inside, left out of the key.
export function changeOf(scope: string, c: Command | Command[], before: Doc, after: Doc, section: string[], repo: string | null): ConfigChange | undefined {
  if (Array.isArray(c)) return undefined;
  const path = c.name === 'config set' ? c.key : changedPath(before, after);
  if (!path.length) return undefined;
  const whole = [...(c.name === 'config set' ? section : []), ...path];
  const [was, now] = [at(before, whole) ?? null, at(after, whole) ?? null];
  const redacted = path.some((k) => SECRET_KEY.test(k)) || secretive(was) || secretive(now);
  return { scope, key: path.join('.'), before: redacted ? null : was, after: redacted ? null : now, redacted, repo };
}

const REPO = /^[\w.-]+\/[\w.-]+(?:#\d+)?$/;
// The first line of a refusal that says why: past the loader's header.
const reasonOf = (error: string) => {
  const lines = error.split('\n').map((l) => l.trim()).filter(Boolean);
  return (lines.find((l) => !l.startsWith('not written: the loader refuses')) ?? lines[0] ?? '').slice(0, 200) || null;
};
const scopeOf = (args: string[]) => (args.includes('--scope') ? args[args.indexOf('--scope') + 1] : undefined) ?? 'user';
// The first argument after the subcommand that is no flag and no flag's value, else the first that is no flag.
const subject = (args: string[]) => args.slice(1).find((x, i, all) => !x.startsWith('-') && !all[i - 1]?.startsWith('-')) ?? args.slice(1).find((x) => !x.startsWith('-')) ?? '';
const [FLOW, PROPOSALS, EXT] = [['save', 'delete'], ['file', 'dismiss', 'restore'], ['add', 'approve', 'update', 'set', 'grant', 'revoke', 'remove']];
// The command and target of a write command, none for a command that only reads.
function acted(c: Command): { command: string; target: string } | undefined {
  switch (c.name) {
    case 'config set': return { command: c.name, target: `${c.scope} ${c.key.join('.')}` };
    case 'triggers toggle': return { command: `triggers ${c.enable ? 'enable' : 'disable'}`, target: `${c.scope} ${c.trigger}` };
    case 'triggers remove': return { command: c.name, target: `${c.scope} ${c.trigger}` };
    case 'setup': return c.plan === undefined ? { command: c.name, target: c.path } : undefined;
    case 'pause': case 'resume': case 'merge': return { command: c.name === 'merge' ? `merge ${c.on ? 'on' : 'off'}` : c.name, target: c.repo };
    case 'watch add': case 'watch remove': return { command: c.name, target: c.target };
    case 'cap': case 'take': case 'handback': case 'cancel': return { command: c.name, target: c.task };
    case 'gate': return { command: `gate ${c.args[0] ?? ''}`.trim(), target: c.args[1] ?? c.args[0] ?? c.name };
    case 'ready': case 'hold': case 'release': return { command: c.name, target: c.issue };
    case 'answer': return { command: c.name, target: c.target };
    case 'issue new': return { command: c.name, target: c.repo };
    case 'model': return c.verb === 'set' || c.verb === 'clear' ? { command: `model ${c.verb}`, target: c.issue } : undefined;
    case 'attention': return c.verb === 'list' ? undefined : { command: `attention ${c.verb}`, target: c.ids.join(' ') };
    case 'queue add': case 'queue move': case 'queue remove': return { command: c.name, target: c.issue };
    case 'batch start': return { command: c.name, target: c.issues[0] ?? '' };
    case 'batch drop': return { command: c.name, target: c.issue };
    case 'flow': return FLOW.includes(c.args[0] ?? '') ? { command: `flow ${c.args[0]}`, target: c.args[0] === 'delete' ? c.args[1] ?? '' : `${scopeOf(c.args)} flow` } : undefined;
    case 'proposals': return PROPOSALS.includes(c.args[0] ?? '') ? { command: `proposals ${c.args[0]}`, target: c.args[1] ?? '' } : undefined;
    case 'ext': return EXT.includes(c.args[0] ?? '') ? { command: `ext ${c.args[0]}`, target: subject(c.args) } : undefined;
    default: return undefined;
  }
}

// Records the write command c, which refused with error or ended ok, through the plugin's history script. A failed record warns and
// never changes the command's own result.
export function record(c: Command, error: string | undefined, config: ConfigChange | undefined) {
  const what = acted(c);
  if (!what) return;
  const { repo: scoped, ...shown } = config ?? { repo: null };
  const row = { actor: process.env['CEDARLOOM_ACTOR'] === 'app' ? 'app' : 'cli', ...what, repo: /^(?:flow|ext) /.test(what.command) ? scoped : REPO.exec(what.target)?.[0] ?? scoped, outcome: error === undefined ? 'ok' : 'refused', reason: error === undefined ? null : reasonOf(error), config: config ? shown : null };
  try {
    const out = run(process.execPath, [pluginScript('packages/watcher/src/history.mts'), 'record', JSON.stringify(row)]);
    if (out.status !== 0) throw new Error(out.stderr.trim() || `exit status ${out.status}`);
  } catch (e) {
    console.error(`warning: the action was not recorded: ${(e as Error).message}`);
  }
}
