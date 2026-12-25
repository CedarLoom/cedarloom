// The names two risk classes had before there were four. A config that still holds one is refused with one error that says where each
// stands: a project config's unknown key is only left out (layers.mts projectErrors), so a gate set under an old name would hold no more.
import { OLD_RISKS } from '@cedarloom/shared/ranks';
import { fold } from '@cedarloom/shared/fold';
import { globMatcher } from '@cedarloom/shared/glob';
import { LABELS } from './settings-guard.mts';
import { entries, isObject, shown } from './values.mts';

const OLD = Object.keys(OLD_RISKS);
// The most places one error names, and the most of a key's characters: a project's file is a stranger's.
const PLACES = 200, KEY_SHOWN = 100;
const named = (key: string) => shown(key.slice(0, KEY_SHOWN));
const RENAMED = `${Object.entries(OLD_RISKS).map(([old, now]) => `the risk class "${old}" is now "${now}"`).join(', ')}; "low" is new below "medium" and has a value of its own, so set it too where you made "routine" stricter`;
// The old names among value, the keys of an object or the entries of a list, each as its path below path.
const oldIn = (value: unknown, path: string): string[] => (Array.isArray(value) ? value.filter((v) => OLD.includes(v as string)).map((v) => `${path}: ${String(v)}`)
  : isObject(value) ? OLD.filter((name) => value[name] !== undefined).map((name) => `${path}.${name}`) : []);
const at = (value: unknown, ...keys: string[]) => keys.reduce<unknown>((v, key) => (isObject(v) ? v[key] : undefined), value);
const each = (value: unknown, path: string, of: (entry: unknown, path: string) => string[], key = (k: string) => `[${JSON.stringify(named(k))}]`): string[] =>
  (isObject(value) ? entries(value).flatMap(([k, entry]) => of(entry, `${path}${key(k)}`)) : []);
const inRows = (rows: unknown, path: string) => each(rows, path, oldIn, (k) => `.${named(k)}`);

// The old names in the settings per class of one section, its key paths after prefix.
function inSection(section: unknown, prefix: string): string[] {
  const rules = at(section, 'flow', 'select');
  return [
    ...['build', 'review', 'verify'].flatMap((role) => oldIn(at(section, 'models', role), `${prefix}models.${role}`)),
    ...oldIn(at(section, 'flow', 'gates'), `${prefix}flow.gates`),
    ...oldIn(at(section, 'flow', 'batch', 'flow'), `${prefix}flow.batch.flow`),
    ...(Array.isArray(rules) ? rules.flatMap((rule, i) => oldIn(at(rule, 'when', 'risk'), `${prefix}flow.select[${i}].when.risk`)) : []),
    ...inRows(at(section, 'autonomy', 'actions'), `${prefix}autonomy.actions`),
  ];
}

// The deepest a setting stands is 11 levels (watch.owners.<o>.repos.<r>.flow.select[i].when.labels[j]); what a file nests below this is no setting.
const DEEPEST = 16;
type Text = { path: string; key: string; text: string };
// Every text of value down to DEEPEST with its path and the last key above it, in the order of the file; a guard section names no risk class, unlike what an owner or a repository named guard sets.
function textsOf(value: unknown, path = '', key = '', depth = 0): Text[] {
  if (typeof value === 'string') return [{ path, key, text: value }];
  if (depth === DEEPEST) return [];
  if (Array.isArray(value)) return value.flatMap((v, i) => textsOf(v, `${path}[${i}]`, key, depth + 1));
  return isObject(value) ? entries(value).filter(([k]) => k !== 'guard' || key === 'owners' || key === 'repos').flatMap(([k, v]) => textsOf(v, /^\w+$/.test(k) ? `${path}${path && '.'}${k.slice(0, KEY_SHOWN)}` : `${path}[${JSON.stringify(named(k))}]`, k, depth + 1)) : [];
}
// The prefixes doc gives risk labels in its labels sections.
export const riskPrefixes = (doc: unknown): string[] => textsOf(doc).filter(({ path }) => /(^|\.)labels\.risk$/.test(path)).map(({ text }) => text);
// The texts of doc that name a risk label by an old class name under one of prefixes, as a flow rule, a trigger's filter or an action's block list
// does: it would match no issue once the label has its new name. A glob in a list of labels counts where it holds the old name and not the new one.
function labelsIn(doc: unknown, prefixes: string[]): string[] {
  const pairs = prefixes.flatMap((prefix) => Object.entries(OLD_RISKS).map(([old, now]) => [fold(`${prefix}:${old}`), fold(`${prefix}:${now}`)] as const));
  const names = ({ key, text }: Text) => {
    const name = fold(text), holds = /[*?]/.test(name) && ['label', 'labels'].includes(key) ? globMatcher(name) : (label: string) => label === name;
    return pairs.some(([old, now]) => holds(old) && !holds(now));
  };
  return textsOf(doc).filter(names).map(({ path, text }) => `${path}: ${shown(text)}`);
}

// The error of a config file's old class names over every section that holds a setting per class or names a risk label, or none. prefixes: those the
// user config gives risk labels, which a project config does not hold.
export function oldRiskErrors(doc: Record<string, unknown>, prefixes: string[]): string[] {
  const section = (entry: unknown, path: string) => inSection(entry, `${path}.`);
  const found = [
    ...inSection(doc, ''),
    ...each(at(doc, 'autonomy', 'levels'), 'autonomy.levels', inRows),
    ...each(doc['owners'], 'owners', section),
    ...each(doc['repos'], 'repos', section),
    ...each(at(doc, 'watch', 'repos'), 'watch.repos', section),
    ...each(at(doc, 'watch', 'owners'), 'watch.owners', (entry, path) => [...section(entry, path), ...each(at(entry, 'repos'), `${path}.repos`, section)]),
  ];
  found.push(...labelsIn(doc, [LABELS.risk, ...prefixes]));
  const more = found.length > PLACES ? ` and ${found.length - PLACES} more` : '';
  return found.length ? [`${found.slice(0, PLACES).join(', ')}${more}: ${RENAMED}`] : [];
}
