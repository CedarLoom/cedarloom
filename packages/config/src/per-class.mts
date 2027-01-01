// The refusals of a setting that answers per risk class, each with the form that means the same, or the class no form fits.
import { type Answer, ANSWERS, type Risk, RISKS } from '@cedarloom/shared/ranks';
import { type Action, ACTIONS, type AnswerRow, BUILT_IN, contextsOf, isScoped, type Overrides, presetRow, READ_AT, risksOf, rowOver, settingOf, stricter, upToOf } from './action-rows.mts';
import { FLOW } from './flow-gates.mts';
import { type Gate, GATE_FIELDS, GATE_KEYS, GATES, type Gates, gatesByRisk, STARTS } from './gates.mts';
import { shown, valueAt } from './values.mts';
import { isObject } from '@cedarloom/shared/is-object';

const holdsClasses = (value: unknown): value is Record<string, unknown> => isObject(value) && RISKS.some((r) => value[r] !== undefined);
const isAnswer = (v: unknown): v is Answer => (ANSWERS as readonly unknown[]).includes(v);

// Whether value, a row of an action read at several classes, answers per class: classes to answers, or one answer but ask for all.
export const isPerClassRow = (value: unknown): boolean => value === 'allow' || value === 'notify' || (holdsClasses(value) && value['upTo'] === undefined && value['answer'] === undefined);
// row with the answers value sets over it, per class or as a row takes them now.
const over = (row: AnswerRow, value: unknown): AnswerRow => (holdsClasses(value) ? Object.fromEntries(RISKS.map((r) => [r, isAnswer(value[r]) ? value[r] : row[r]])) as AnswerRow : rowOver(row, value as Overrides[Action]));

// Whether value, a row of a later place, sets an answer: a row as they are taken now replaces every class of the ones before it.
const answers = (value: unknown): boolean => typeof value === 'string' || (isObject(value) && ['upTo', 'answer', ...RISKS].some((key) => value[key] !== undefined));

// The refusal of value, the per-class row of action a at path, which gives the rows merged, one in each place it holds in.
function rowRefusal(path: string, a: Action, value: unknown, merged: AnswerRow[], project: boolean): string {
  const risks = risksOf(a), row = merged[0]!, takes = `${path}: takes "ask" or the highest risk class it answers at, not an answer per class`;
  const open = risks.find((r) => merged.some((m) => m[r] !== row[r]));
  if (open) return `${takes}; ${open} has no match: it is left to the level, which answers it differently in your owners and repos entries; set "upTo" in each`;
  const at = risks.findIndex((r, i) => i > 0 && row[r] !== 'ask' && row[r] !== row[risks[i - 1]!]);
  if (at > 0) return `${takes}; ${risks[at]} has no match: it answers ${row[risks[at]!]} where ${risks[at - 1]} answers ${row[risks[at - 1]!]}, and a row gives one answer up to a class and asks above it`;
  const lists = isObject(value) && isScoped(a) ? Object.fromEntries((project ? ['block'] : ['allow', 'block']).filter((l) => value[l] !== undefined).map((l) => [l, value[l]])) : {};
  const form = upToOf(a, row);
  return `${takes}; write "${a}": ${shown(JSON.stringify(Object.keys(lists).length ? { ...(form === 'ask' ? { answer: form } : form), ...lists } : form))}`;
}
// The refusal of a per-class row of the project config, which only moves a class toward ask, each at least as far as the one below it.
export function projectRowRefusal(path: string, a: Action, value: unknown): string {
  const row = over(rowOver(presetRow('full'), 'allow'), value);
  let below: Answer = 'allow';
  return rowRefusal(path, a, value, [Object.fromEntries(RISKS.map((r) => [r, below = stricter(row[r], below)])) as AnswerRow], true);
}
// The refusals of the per-class rows of the user config doc, else valid in shape: each row's by what it gives, over the rows below it, in
// every place it holds in and no later row answers instead.
export function rowRefusals(doc: Record<string, unknown>): string[] {
  const { levels = {} } = settingOf(doc);
  const found = new Map<string, { a: Action; value: unknown; merged: AnswerRow[] }>();
  for (const a of ACTIONS.filter((one) => !READ_AT[one])) {
    for (const [level, layers] of [...Object.keys(levels).filter((name) => !name.startsWith('//')).map((name): [string, [string, Overrides | undefined][]] => [name, []]), ...contextsOf(doc)]) {
      const isBuiltIn = BUILT_IN.includes(level);
      let row = presetRow(isBuiltIn ? level as Parameters<typeof presetRow>[0] : 'none');
      const places = [...(isBuiltIn ? [] : [[`autonomy.levels.${level}`, levels[level]] as const]), ...layers];
      for (const [i, [path, set]] of places.entries()) {
        const value: unknown = set?.[a];
        row = over(row, value);
        if (!isPerClassRow(value) || places.slice(i + 1).some(([, later]) => answers(later?.[a]))) continue;
        const at = `${path}.${a}`, held = found.get(at) ?? { a, value, merged: [] };
        held.merged.push(row);
        found.set(at, held);
      }
    }
  }
  return [...found].map(([path, { a, value, merged }]) => rowRefusal(path, a, value, merged, false));
}

// Whether value, a config's flow.gates, holds an object per class.
export const isPerClassGates = holdsClasses;
type Rows = Record<Risk, Gate>;
// rows with what gates sets over them, per class or as flow.gates takes it now.
function gatesOver(rows: Rows, gates: unknown): Rows {
  if (!isObject(gates)) return rows;
  const from = RISKS.find((r) => rows[r].recheck === 'always') ?? 'never', { recheck } = rows.low, own = isObject(gates['recheck']) ? gates['recheck'] : {};
  const starts = (key: 'review' | 'spec' | 'securityReview') => { const set = gates[key]; return (STARTS as readonly unknown[]).includes(set) ? { [key]: set } : {}; };
  const next = gatesByRisk({ ...GATES, ...starts('review'), ...starts('spec'), ...starts('securityReview'), ...(typeof gates['fixRounds'] === 'number' ? { fixRounds: gates['fixRounds'] } : {}), ...(typeof gates['criticalFixRounds'] === 'number' ? { criticalFixRounds: gates['criticalFixRounds'] } : {}), recheck: { from, below: recheck === 'always' ? 'blocking' : recheck, ...own } });
  return Object.fromEntries(RISKS.map((risk) => {
    const cells = isObject(gates[risk]) ? gates[risk] : {};
    return [risk, Object.fromEntries(GATE_FIELDS.map((field) => {
      if (typeof cells[field] === typeof rows[risk][field]) return [field, cells[field]];
      return [field, gates[field === 'fixRounds' && risk === 'critical' ? 'criticalFixRounds' : field] === undefined ? rows[risk][field] : next[risk][field]];
    }))];
  })) as Rows;
}
// The refusal of value, the per-class flow.gates at path. before: the sections of the user config before it, whose gates it goes over. The
// project config (project) leaves the fix rounds below critical to the user.
export function gatesRefusal(value: Record<string, unknown>, path: string, before: unknown[], project: boolean): string {
  const rows = [...before.map((section) => (isObject(section) ? valueAt(section, ['flow', 'gates']) : undefined)), value].reduce<Rows>(gatesOver, FLOW.gates);
  const sets = (field: keyof Gate, risks: readonly Risk[] = RISKS) => risks.some((r) => valueAt(value, [r, field]) !== undefined);
  const form: Partial<Record<keyof Gates, unknown>> = Object.fromEntries(GATE_KEYS.filter((key) => value[key] !== undefined).map((key) => [key, value[key]])), none: string[] = [];
  for (const field of ['review', 'spec', 'securityReview'] as const) {
    if (!sets(field)) continue;
    const from = RISKS.findIndex((r) => rows[r][field]), gap = from < 0 ? undefined : RISKS.slice(from).find((r) => !rows[r][field]);
    if (gap) none.push(`${field} of ${gap}, which is off where ${RISKS[from]} has it on`);
    else form[field] = RISKS[from] ?? 'never';
  }
  if (sets('recheck')) {
    const always = RISKS.findIndex((r) => rows[r].recheck === 'always'), from = always < 0 ? RISKS.length : always, { recheck: below } = rows.low;
    const gap = RISKS.find((r, i) => (i >= from ? rows[r].recheck !== 'always' : rows[r].recheck !== below));
    if (gap) none.push(`recheck of ${gap}, which is ${rows[gap].recheck} where ${RISKS[RISKS.indexOf(gap) - 1]} is ${rows[RISKS[RISKS.indexOf(gap) - 1]!].recheck}`);
    else form.recheck = { from: RISKS[from] ?? 'never', ...(from > 0 ? { below } : {}) };
  }
  if (sets('fixRounds', ['low', 'medium', 'high'])) {
    const gap = (['medium', 'high'] as const).find((r) => rows[r].fixRounds !== rows.low.fixRounds);
    if (project) none.push('fixRounds of low, medium and high, which only the user or local config sets');
    else if (gap) none.push(`fixRounds of ${gap}, which is ${rows[gap].fixRounds} where low is ${rows.low.fixRounds}`);
    else form.fixRounds = rows.low.fixRounds;
  }
  if (sets('fixRounds', ['critical'])) form.criticalFixRounds = rows.critical.fixRounds;
  const write = Object.keys(form).length ? `write "gates": ${shown(JSON.stringify(form))}` : none.length ? '' : 'leave it out, as it sets nothing';
  return `${path}: takes one value per gate, not an object per risk class; ${[write, ...none.map((gate) => `no match for ${gate}`)].filter(Boolean).join('; ')}`;
}
