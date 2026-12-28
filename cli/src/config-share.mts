// One part of the user config as a plain piece of cedarloom.json: what config export prints of it, and what config import takes of such a
// file. The file comes from somebody else, so the import takes only the parts below and none that loosens what holds here.
import { isOwn, RULE_ACTIONS, type RuleId, ruleHolds, RULES } from '@cedarloom/config/guard-rules';
import { DEFAULT_TRIGGERS } from '@cedarloom/config/triggers';
import { escaped } from '@cedarloom/shared/child';
import { redact } from '@cedarloom/shared/redact';
import { edit, type SetKey } from './config-edit.mts';
import { type Doc, isObject } from './values.mts';

// The sections whose entries are parts.
const SECTIONS = [['flow', 'triggers'], ['guard', 'rules'], ['autonomy', 'levels'], ['models'], ['labels']];
export const PARTS = 'flow.triggers.<name>, guard.rules.<id>, autonomy.levels.<name>, models.<role> or labels.<role>';
const within = (path: string[], section: string[]) => section.every((key, i) => path[i] === key);
const isPart = (path: string[]) => SECTIONS.some((section) => path.length === section.length + 1 && within(path, section));
export function partPath(text: string): string[] | undefined {
  const path = text.split('.');
  return isPart(path) && path.at(-1) ? path : undefined;
}
const valueAt = (doc: unknown, path: string[]) => path.reduce<unknown>((v, key) => (isObject(v) && Object.hasOwn(v, key) ? v[key] : undefined), doc);
const entries = (v: unknown): [string, unknown][] => (isObject(v) ? Object.entries(v).filter(([key]) => !key.startsWith('//')) : []);
const names = (v: unknown) => entries(v).map(([key]) => key);

// The fields that hold accounts, a repository, a search in a tracker's own language or a command, whatever their value.
const NEVER = ['authors', 'assignees', 'reviewers', 'repo', 'query', 'precheck'];
// The fields whose names may hold a slash or an @ that stands for no repository, path or account.
const SLASHED = ['flow', 'timezone', 'model', 'package', 'path', 'labels', 'label', 'branches', 'branch', 'tag', 'templates', 'workflows', 'workflow', 'statuses'];
const PATH_OR_URL = /(?:^|[^\w.*?/-])(?:~[\w.-]*)?\/[^\s/]|^~|[a-z]:\\|\\\\|:\/\//i;
const EMAIL = /[^\s@]@[^\s@]/;
const SLASH_OR_LOGIN = /[\w.-]\/[\w.-]|@\w/;
// The logins the config names: the owners of its repositories and the authors it trusts.
function loginsOf(doc: Doc): RegExp | undefined {
  const watch = doc['watch'], owners = valueAt(watch, ['owners']), trusted = doc['trustedAuthors'];
  const repos = [doc['repos'], valueAt(watch, ['repos']), ...entries(owners).map(([, owner]) => valueAt(owner, ['repos']))].flatMap(names);
  const logins = [...names(doc['owners']), ...names(owners), ...repos.map((repo) => repo.split('/')[0]!), ...(Array.isArray(trusted) ? trusted.map(String) : [])].filter(Boolean);
  return logins.length ? new RegExp(`(?<![a-z0-9])(?:${logins.map((login) => login.replace(/[^\w-]/g, '\\$&')).join('|')})(?![a-z0-9])`, 'i') : undefined;
}

// The part at path of the user config doc without what may name a repository, an account, a path of this machine or a secret, and the keys left out for
// it. value is undefined where doc does not set the part or nothing of it is left.
export function exported(doc: Doc, path: string[]): { value: unknown; left: string[] } {
  const left: string[] = [], logins = loginsOf(doc), root = path.join('.');
  const never = path[0] === 'models' ? ['command'] : NEVER;
  const tells = (text: string, key: string) => PATH_OR_URL.test(text) || EMAIL.test(text) || logins?.test(text) || redact(text) !== text || (!SLASHED.includes(key) && SLASH_OR_LOGIN.test(text));
  const kept = (value: unknown, at: string, key: string): unknown => {
    if (typeof value === 'string' && tells(value, key)) { left.push(at); return undefined; }
    if (Array.isArray(value)) {
      const items = value.flatMap((item: unknown, i) => {
        const before = left.length, one = kept(item, `${at}[${i}]`, key);
        // An entry goes whole: one of a rule's match without its option would match more.
        return one === undefined || (isObject(item) && left.length > before) ? [] : [one];
      });
      return items.length || !value.length ? items : undefined;
    }
    if (!isObject(value)) return value;
    return Object.fromEntries(entries(value).flatMap(([k, v]) => {
      const before = left.length, one = never.includes(k) ? undefined : kept(v, `${at}.${k}`, k);
      if (never.includes(k)) left.push(`${at}.${k}`);
      // A level's action goes whole, and then asks: without an entry of its block list it would pass more.
      return one === undefined || (at === root && path[0] === 'autonomy' && left.length > before) ? [] : [[k, one]];
    }));
  };
  return { value: kept(valueAt(doc, path), root, path[0] === 'labels' ? 'label' : ''), left };
}

const plain = (v: unknown): unknown => (Array.isArray(v) ? v.map(plain) : isObject(v) ? Object.fromEntries(entries(v).map(([key, x]) => [key, plain(x)])) : v);
const alike = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
// The paths of each command below value, a models entry: a reviewer's runs on this machine.
const commandsIn = (value: unknown, at: string): string[] => (Array.isArray(value) ? value.flatMap((v, i) => commandsIn(v, `${at}[${i}]`))
  : entries(value).flatMap(([key, v]) => (key === 'command' ? [`${at}.${key}`] : commandsIn(v, `${at}.${key}`))));
// The longest name of an entry that takes a new one where its own is taken.
const LONGEST: Record<string, number> = { flow: 64, guard: 64, autonomy: 32 };
// The path of a new entry: its name, or with a number behind it where the top level, an owner's or a repository's section has one of that name,
// whose switch or fields would else count for it.
function freePath(doc: Doc, path: string[]): string[] {
  const section = path.slice(0, -1), name = path.at(-1)!;
  const taken = [doc, ...['owners', 'repos'].flatMap((key) => entries(doc[key]).map(([, entry]) => entry))].flatMap((layer) => names(valueAt(layer, section)));
  let free = name;
  for (let n = 2; taken.includes(free); n++) free = `${name.slice(0, LONGEST[path[0]!]! - `-${n}`.length)}-${n}`;
  return [...section, free];
}
// What the guard does with a match of a built-in rule by its entry, strictest first.
const ANSWERS = [...RULE_ACTIONS, 'off'];
const strictness = (id: RuleId, entry: unknown) => ANSWERS.indexOf(ruleHolds({ [id]: { ...(isObject(entry) ? entry : {}), layers: {} } }, id).answer);

// What an import of file, the parsed file, changes in the user config doc: the writes, the difference in lines for the terminal, and why any of it is refused, by key.
export function imported(file: Doc, doc: Doc): { edits: SetKey[]; lines: string[]; refused: string[] } {
  const edits: SetKey[] = [], lines: string[] = [], refused: string[] = [];
  const next = structuredClone(doc);
  const refuse = (at: string, why: string) => refused.push(escaped(`${at}: ${why}`));
  const take = (path: string[], given: unknown) => {
    const at = path.join('.'), name = path.at(-1)!, [kind] = path;
    // null in a write removes the entry.
    if (given === null || name === '__proto__') return refuse(at, 'is no value of a part');
    let value = given, isNew = kind === 'flow' || kind === 'autonomy';
    if (kind === 'flow') {
      if ((DEFAULT_TRIGGERS as readonly string[]).includes(name)) return refuse(at, 'is a shipped trigger, which this config has already; change it yourself');
      if (!isObject(given)) return refuse(at, 'must be an object');
      if (given['precheck'] !== undefined) return refuse(`${at}.precheck`, 'is a command that runs on this machine; set it yourself');
      value = { ...given, enabled: false };
    } else if (kind === 'guard') {
      if (!isObject(given)) return refuse(at, 'must be an object');
      if (given['enabled'] === false) return refuse(`${at}.enabled`, 'switches a guard rule off; an import only makes the guard stricter');
      isNew = isOwn(name);
      if (Object.hasOwn(RULES, name) && strictness(name as RuleId, given) > strictness(name as RuleId, valueAt(next, path))) return refuse(at, 'is looser than what holds here; an import only makes the guard stricter');
    } else if (kind === 'models') {
      const commands = commandsIn(given, at);
      for (const command of commands) refuse(command, 'is a command that runs on this machine; set it yourself');
      if (commands.length) return undefined;
    }
    const before = valueAt(next, path);
    if (alike(before, value)) return undefined;
    const key = isNew ? freePath(next, path) : path;
    const change: SetKey = { name: 'config set', scope: 'user', key, value };
    edits.push(change);
    edit(next, change);
    const shown = (sign: string, v: unknown) => (v === undefined ? [] : JSON.stringify(v, null, 2).split('\n').map((line) => `${sign} ${line}`));
    lines.push(...[`${key.join('.')}${alike(key, path) ? '' : ` (${at} in the file; the name is taken here)`}`, ...shown('-', isNew ? undefined : before), ...shown('+', value)].map((line) => escaped(line)));
    return undefined;
  };
  const walk = (value: unknown, path: string[]) => {
    if (isPart(path)) take(path, value);
    else if (isObject(value) && SECTIONS.some((section) => within(section, path))) for (const [key, v] of entries(value)) walk(v, [...path, key]);
    else refuse(path.join('.'), `is yours to set, as an import takes only ${PARTS}`);
  };
  walk(plain(file), []);
  return { edits, lines, refused };
}
