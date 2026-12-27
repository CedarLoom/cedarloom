// The validator words its reasons by the keys of the file; this says the place as the page calls it.
import { isRecord } from './flow-draft.ts';
import { stepName } from './flow-step.ts';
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
  from: 'ui.flows.edit.merge-from',
  strategy: 'ui.flows.edit.strategy',
};

const wordsOf = (why: string): string => {
  const max = /non-empty .*\.\.(\d+) characters$/.exec(why)?.[1];
  if (max !== undefined) return text('ui.flows.reason.length', { max });
  if (why === 'must have at least one transition') return text('ui.flows.reason.no-outcome');
  if (why.startsWith('unreachable from entry')) return text('ui.flows.reason.unreachable');
  return why;
};

const fieldsOf = (path: string): string[] =>
  (path.match(/[a-z]+/gi) ?? []).map((key) => {
    const label = Object.hasOwn(FIELDS, key) ? FIELDS[key] : undefined;
    return label === undefined ? key : text(label);
  });

const stepIdAt = (template: object, index: number): string | undefined => {
  const steps: unknown = 'steps' in template ? template.steps : undefined;
  const step: unknown = Array.isArray(steps) ? steps.at(index) : undefined;
  return isRecord(step) && typeof step['id'] === 'string' ? step['id'] : undefined;
};

/** A validator's reason in the page's words, and the step it is about, if any. */
export const plainReason = (reason: string, template: object): { message: string; step: string | undefined } => {
  const bare = reason.replace(/^dominance \(\w+\): /, '');
  const found = /^flow\.(?:steps\[(\d+)\]|step ([a-z0-9_-]+)|(?=[a-z]))([\w.[\]]*): (.*)$/i.exec(bare);
  if (found === null) return { message: bare, step: undefined };
  const [, index, named, path = '', why = ''] = found;
  const step = named ?? (index === undefined ? undefined : stepIdAt(template, Number(index)));
  const place = [
    ...(step === undefined ? [] : [text('ui.flows.reason.step', { name: stepName(step) })]),
    ...fieldsOf(path),
  ];
  return { message: place.length === 0 ? wordsOf(why) : `${place.join(', ')}: ${wordsOf(why)}`, step };
};
