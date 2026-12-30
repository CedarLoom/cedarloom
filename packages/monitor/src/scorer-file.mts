// The scorer file (docs/plugins/scorers.md): reads one scorer's front matter and rubric or command, as score.mts loads it.
import { dirname } from 'node:path';
import { FRONT_MATTER, readFrontMatter, type FrontMatter } from '@cedarloom/shared/front-matter';

type Finding = { rule: string; file: string; line: number | null; message: string };
const error = (rule: string, file: string, line: number | null, message: string): Finding => ({ rule, file, line, message });
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

// A string field's text, without the line break a block scalar keeps at its end; undefined for any other value.
const fieldText = (fm: FrontMatter, key: string) => {
  const value = fm.data[key];
  return typeof value === 'string' ? value.replace(/\n+$/, '') : undefined;
};

// The keys of fm that are none of keys.
const frontMatterFindings = (file: string, fm: FrontMatter, keys: string[], rule: string, kind: string): Finding[] =>
  Object.keys(fm.data).filter((key) => !keys.includes(key)).map((key) => error(rule, file, fm.lines[key] ?? null, `${key} is no ${kind} front matter key`));

// A scorer file (docs/plugins/scorers.md): its front matter keys besides x- ones, and a label's.
const SCORER_KEYS = ['schemaVersion', 'name', 'description', 'scopeMode', 'labels', 'passingScore', 'samplingRate', 'command'];
const LABEL_KEYS = ['value', 'score', 'description'];
export type Scorer = { name: string; description: string; labels: { value: string; score: number; description: string }[]; passingScore: number; samplingRate: number; rubric: string; command?: { argv: string[]; dir: string } };

// A number from 0 up as YAML reads it, else undefined.
const decimal = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined);
// A scalar's text, else undefined.
const scalarText = (value: unknown) => (typeof value === 'string' ? value : typeof value === 'number' || typeof value === 'boolean' ? String(value) : undefined);

// A scorer file's findings, and the scorer it defines where it has no error.
export function scorerOf(file: string, text: string): { scorer?: Scorer; findings: Finding[] } {
  const fm = readFrontMatter(text);
  if ('error' in fm) return { findings: [error('front-matter', file, fm.line, fm.error)] };
  const bad = (key: string, message: string) => error('scorer-value', file, fm.lines[key] ?? null, message);
  const out = frontMatterFindings(file, fm, [...SCORER_KEYS, ...Object.keys(fm.data).filter((k) => k.startsWith('x-'))], 'scorer-key', 'scorer');
  if (fm.data['schemaVersion'] !== 1) out.push(bad('schemaVersion', 'schemaVersion must be 1'));
  const name = fieldText(fm, 'name')?.trim();
  if (!name) out.push(bad('name', 'name missing'));
  if (fm.data['description'] != null && fieldText(fm, 'description') === undefined) out.push(bad('description', 'description must be a string'));
  if (fieldText(fm, 'scopeMode') !== 'task') out.push(bad('scopeMode', 'scopeMode must be task'));
  const passingScore = decimal(fm.data['passingScore']);
  if (passingScore === undefined || passingScore > 1) out.push(bad('passingScore', 'passingScore must be a number from 0 to 1'));
  const samplingRate = 'samplingRate' in fm.data ? decimal(fm.data['samplingRate']) : 100;
  if (samplingRate === undefined || samplingRate > 100) out.push(bad('samplingRate', 'samplingRate must be a number from 0 to 100'));
  const raw = fm.data['labels'];
  const labels = (Array.isArray(raw) && raw.every(isRecord) ? raw : []).map((l) => ({ value: scalarText(l['value'])?.trim() ?? '', score: decimal(l['score']), description: scalarText(l['description']) ?? '', keys: Object.keys(l), raw: Object.entries(l) }));
  if (labels.length < 2) out.push(bad('labels', 'labels must be a list of at least 2 maps of value, score and description'));
  for (const l of labels) {
    const unknown = l.keys.filter((k) => !LABEL_KEYS.includes(k) && !k.startsWith('x-'));
    if (unknown.length) out.push(bad('labels', `${unknown.join(', ')} is no label key`));
    if (l.raw.some(([k, v]) => (LABEL_KEYS.includes(k) || k.startsWith('x-')) && typeof v === 'object' && v !== null)) out.push(bad('labels', `label ${l.value}: a value is not a scalar`));
    if (!l.value) out.push(bad('labels', 'a label has no value'));
    if (l.score === undefined || l.score > 1) out.push(bad('labels', `label ${l.value}: score must be a number from 0 to 1`));
  }
  if (new Set(labels.map((l) => l.value)).size !== labels.length) out.push(bad('labels', 'label values must differ'));
  if (passingScore !== undefined && labels.length >= 2 && !(labels.some((l) => (l.score ?? -1) >= passingScore) && labels.some((l) => (l.score ?? 2) < passingScore)))
    out.push(bad('labels', 'labels need one score at or above passingScore and one below it'));
  const rubric = text.replace(/\r\n/g, '\n').replace(FRONT_MATTER, '').trim();
  const argv = fm.data['command'];
  const command = 'command' in fm.data;
  if (command && !(Array.isArray(argv) && argv.every((a) => typeof a === 'string') && argv[0])) out.push(bad('command', 'command must be a list of the program and its arguments, each a string'));
  if (!command && !rubric) out.push(error('scorer-value', file, null, 'the rubric, the text after the front matter, is empty'));
  if (command && rubric) out.push(bad('command', 'a command takes the place of the rubric: leave out the text after the front matter'));
  if (out.length) return { findings: out };
  const description = fieldText(fm, 'description') ?? '';
  const scorer = { name: name!, description, labels: labels.map(({ value, score, description: d }) => ({ value, score: score!, description: d })), passingScore: passingScore!, samplingRate: samplingRate!, rubric, ...(command ? { command: { argv: argv as string[], dir: dirname(file) } } : {}) };
  return { scorer, findings: out };
}
