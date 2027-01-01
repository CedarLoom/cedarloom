// The validator words its reasons by the keys of the file; this says the place as the page calls it.
import { isObject } from './setting-rows.ts';
import { stepField, stepName } from './flow-step.ts';
import { text } from './message.ts';
import type { MessagePlaceholders } from './messages/catalog.ts';

const FIELDS: Readonly<Record<string, keyof MessagePlaceholders>> = {
  name: 'ui.flows.edit.name',
  description: 'ui.flows.edit.description',
  entry: 'ui.flows.edit.entry',
  id: 'ui.flows.edit.template-id',
  kind: 'ui.flows.edit.kind',
  writeAccess: 'ui.flows.edit.write-access',
  stage: 'ui.flows.edit.stage',
  transitions: 'ui.flows.transitions',
  skill: 'ui.flows.edit.skill',
  script: 'ui.flows.edit.script',
  text: 'ui.flows.edit.text',
  file: 'ui.flows.edit.file',
  agent: 'ui.flows.edit.agent',
  model: 'ui.flows.edit.model',
  effort: 'ui.flows.edit.effort',
  gateKind: 'ui.flows.edit.gate-kind',
  targets: 'ui.flows.edit.targets',
  branches: 'ui.flows.edit.branches',
  modelRole: 'ui.flows.edit.model-role',
  run: 'ui.flows.edit.program',
  exits: 'ui.flows.edit.exits',
  loop: 'ui.flows.edit.loop',
  outcome: 'ui.flows.edit.outcome',
  from: 'ui.flows.edit.merge-from',
  strategy: 'ui.flows.edit.strategy',
};

// What a reason of the validator says, in the page's words; one that is not here shows as the validator words it.
const WORDS: readonly (readonly [RegExp, (found: string) => string])[] = [
  [/non-empty .*\.\.(\d+) characters$/, (max) => text('ui.flows.reason.length', { max })],
  [/^must have at least one transition$/, () => text('ui.flows.reason.no-outcome')],
  [/^unreachable from entry/, () => text('ui.flows.reason.unreachable')],
  [/^cannot reach any end step$/, () => text('ui.flows.reason.no-end')],
  [/exactly one of file and text$/, () => text('ui.flows.reason.instruction')],
  [/exactly one of script and run$/, () => text('ui.flows.reason.script')],
  [/^must be a program's name on PATH$/, () => text('ui.flows.reason.program')],
  [/^must be (?:a string|a non-empty string|a valid fanOut step id)$/, () => text('ui.flows.reason.missing')],
  [/^invalid (?:template|step|branch) id$/, () => text('ui.flows.reason.id')],
];

const wordsOf = (why: string): string => {
  for (const [pattern, words] of WORDS) {
    const found = pattern.exec(why);
    if (found !== null) return words(found[1] ?? '');
  }
  return why;
};

const stepLabel = (id: string): string => text('ui.flows.reason.step', { name: stepName(id) });

const recordAt = (list: unknown, index: number): Record<string, unknown> => {
  const one: unknown = Array.isArray(list) ? list[index] : undefined;
  return isObject(one) ? one : {};
};

const fieldLabel = (key: string): string => {
  const label = Object.hasOwn(FIELDS, key) ? FIELDS[key] : undefined;
  return label === undefined ? key : text(label);
};

// The name the page gives item `index` of a list of the file, undefined for a list it does not number.
const itemLabel = (key: string, index: string | undefined): string | undefined => {
  if (index === undefined) return undefined;
  const n = String(Number(index) + 1);
  if (key === 'branches') return text('ui.flows.edit.branch', { n });
  if (key === 'targets') return text('ui.flows.edit.fan-target', { n });
  return undefined;
};

// Follows a path of the file, as .steps[2].branches[0].step run, to the names the page gives its places. `step` is the flow's own step on it.
const placesOf = (path: string, template: object): { places: string[]; step: string | undefined } => {
  const places: string[] = [];
  let step: string | undefined;
  let at: Record<string, unknown> = { ...template };
  for (const [, named, key = '', index] of path.matchAll(/\.(?:step ([a-z0-9-]+)|([\w$-]+)(?:\[(\d+)\])?)/gi)) {
    if (index !== undefined) at = recordAt(at[key], Number(index));
    const id = named ?? (key === 'steps' ? stepField(at, 'id') : undefined);
    step ??= id;
    places.push(id === undefined ? (itemLabel(key, index) ?? fieldLabel(key)) : stepLabel(id));
  }
  return { places, step };
};

/** A validator's reason in the page's words, and the step of the flow it is about, if any. */
export const plainReason = (reason: string, template: object): { message: string; step: string | undefined } => {
  // A step that writes needs its checks before an end; the validator says so without a path.
  const unchecked =
    /workspace step ([a-z0-9-]+) can reach .* without a passing (?:fresh )?read-only (gate|review|securityReview) step$/.exec(
      reason,
    );
  if (unchecked !== null) {
    const [, id = '', check = ''] = unchecked;
    return { message: `${stepLabel(id)}: ${text('ui.flows.reason.unchecked', { check })}`, step: id };
  }
  const found = /^flow((?:\.(?:step [a-z0-9-]+|[\w$-]+(?:\[\d+\])?))+): (.*)$/i.exec(reason);
  if (found === null) return { message: reason, step: undefined };
  const [, path = '', why = ''] = found;
  const { places, step } = placesOf(path, template);
  return { message: `${places.join(', ')}: ${wordsOf(why)}`, step };
};
