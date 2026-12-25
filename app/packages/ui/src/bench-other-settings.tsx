import { type BenchConfiguration, type BenchToday, ChoiceRisk } from '@cedarloom/core';
import { Button, Checkbox, Group, NumberInput, Stack, Text, TextInput } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import { text } from './message.ts';
import { type CandidateItem, CandidateList } from './role-candidates.tsx';

type JsonObject = NonNullable<BenchConfiguration['settings']>;
export type Models = BenchToday['models'];
type Model = Models[number];

const itemOf = ({ agent, model, effort }: Model): CandidateItem => ({ agent, model, effort: effort ?? null });
const modelOf = ({ agent, model, effort }: CandidateItem): Model => ({
  agent,
  model: model.trim(),
  ...(effort === null ? {} : { effort }),
});

/** One model to pick: its agent, its name and its effort. */
export const ModelFields = ({
  id,
  model,
  models,
  disabled = false,
  change,
}: {
  id: string;
  model: Model;
  models: Models;
  disabled?: boolean;
  change: (model: Model) => void;
}): ReactNode => (
  <CandidateList
    idPrefix={id}
    candidates={[itemOf(model)]}
    agents={[...new Set(models.map(({ agent }) => agent))]}
    knownModels={Object.fromEntries(
      [...Map.groupBy(models, ({ agent }) => agent)].map(([agent, own]) => [
        agent,
        [...new Set(own.map((one) => one.model))],
      ]),
    )}
    disabled={disabled}
    only
    onChange={([next]) => {
      if (next !== undefined) change(modelOf(next));
    }}
  />
);

const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const settingAt = (settings: unknown, path: readonly string[]): unknown =>
  path.reduce((at, key) => (isObject(at) ? at[key] : undefined), settings);

// The settings with the value at a path, or without it for undefined; an object left empty goes too.
const withSetting = (
  settings: JsonObject,
  [key = '', ...rest]: readonly string[],
  value: JsonObject[string] | undefined,
): JsonObject => {
  const { [key]: inner, ...others } = settings;
  const next = rest.length === 0 ? value : withSetting(isObject(inner) ? inner : {}, rest, value);
  return next === undefined || (rest.length > 0 && Object.keys(next ?? {}).length === 0)
    ? others
    : { ...others, [key]: next };
};

const ROUNDS = ChoiceRisk.options.map((risk) => ['flow', 'gates', risk, 'fixRounds']);
const CHECKER = ['models', 'verify'];
const RULES = ['rules', 'extra'];

// Another model in place of the one your settings pick; its fields keep their place while it is off.
const OwnModel = ({
  id,
  name,
  model,
  models,
  change,
}: {
  id: string;
  name: string;
  model: Model | undefined;
  models: Models;
  change: (model: Model | undefined) => void;
}): ReactNode => {
  const shown = model ?? models[0];
  if (shown === undefined) return null;
  return (
    <Stack gap={4} role="group" aria-label={name}>
      <Checkbox
        label={name}
        checked={model !== undefined}
        onChange={({ currentTarget: { checked } }) => change(checked ? shown : undefined)}
      />
      <ModelFields id={id} model={shown} models={models} disabled={model === undefined} change={change} />
    </Stack>
  );
};

/** What else of a setup can differ from your settings, undefined where yours count. */
type Others = {
  review: Model | undefined;
  checker: Model | undefined;
  rounds: number | undefined;
  rules: string | undefined;
  cap: number | undefined;
};

const jsonOf = ({ agent, model, effort }: Model): JsonObject => ({
  agent,
  model,
  ...(effort === undefined ? {} : { effort }),
});

const checkerOf = (value: unknown): Model | undefined => {
  const first: unknown = Array.isArray(value) ? value[0] : undefined;
  if (!isObject(first)) return undefined;
  const { agent, model, effort } = first;
  if (typeof agent !== 'string' || typeof model !== 'string') return undefined;
  return { agent, model, ...(typeof effort === 'string' ? { effort } : {}) };
};

const othersOf = ({ review, tokenCap, settings }: BenchConfiguration): Others => {
  const rounds = new Set(ROUNDS.map((path) => settingAt(settings, path)));
  const [round] = rounds;
  const rules = settingAt(settings, RULES);
  return {
    review,
    checker: checkerOf(settingAt(settings, CHECKER)),
    rounds: rounds.size === 1 && typeof round === 'number' ? round : undefined,
    rules: typeof rules === 'string' ? rules : undefined,
    cap: tokenCap,
  };
};

// The setup with the others in place; its settings this form does not show stay, also rounds that differ by risk class.
const withOthers = (configuration: BenchConfiguration, { review, checker, rounds, rules, cap }: Others) => {
  const given: (readonly [readonly string[], JsonObject[string] | undefined])[] = [
    [CHECKER, checker && [jsonOf(checker)]],
    [RULES, rules],
    ...(rounds === othersOf(configuration).rounds ? [] : ROUNDS.map((path) => [path, rounds] as const)),
  ];
  const settings = given.reduce((all, [path, value]) => withSetting(all, path, value), configuration.settings ?? {});
  return {
    ...configuration,
    review,
    tokenCap: cap,
    settings: Object.keys(settings).length === 0 ? undefined : settings,
  };
};

// The rounds, the rule texts and the token limit; an empty field keeps yours.
const Limits = ({ others, change }: { others: Others; change: (patch: Partial<Others>) => void }): ReactNode => (
  <>
    <NumberInput
      label={text('ui.bench.setup.rounds')}
      min={0}
      max={5}
      clampBehavior="strict"
      allowDecimal={false}
      value={others.rounds ?? ''}
      onChange={(value) => change({ rounds: typeof value === 'number' ? value : undefined })}
    />
    <TextInput
      label={text('ui.bench.setup.rules')}
      description={text('ui.bench.setup.rules-hint')}
      value={others.rules ?? ''}
      onChange={({ currentTarget: { value } }) => change({ rules: value === '' ? undefined : value })}
    />
    <NumberInput
      label={text('ui.bench.setup.cap')}
      min={1}
      allowDecimal={false}
      value={others.cap ?? ''}
      onChange={(value) => change({ cap: typeof value === 'number' && value >= 1 ? value : undefined })}
    />
  </>
);

/** What else of a setup can differ from your settings, as a dialog holds it; Save gives the setup with it. */
export const OtherSettings = ({
  configuration,
  models,
  save,
  close,
}: {
  configuration: BenchConfiguration;
  models: Models;
  save: (configuration: BenchConfiguration) => void;
  close: () => void;
}): ReactNode => {
  const [others, setOthers] = useState(() => othersOf(configuration));
  const change = (patch: Partial<Others>): void => setOthers((prev) => ({ ...prev, ...patch }));
  return (
    <Stack>
      <Text size="sm" c="dimmed">
        {text('ui.bench.setup.other-about')}
      </Text>
      <OwnModel
        id="bench-reviewer"
        name={text('ui.bench.setup.reviewer')}
        model={others.review}
        models={models}
        change={(review) => change({ review })}
      />
      <OwnModel
        id="bench-checker"
        name={text('ui.bench.setup.checker')}
        model={others.checker}
        models={models}
        change={(checker) => change({ checker })}
      />
      <Limits others={others} change={change} />
      <Group justify="flex-end" gap="xs">
        <Button variant="default" onClick={close}>
          {text('ui.feature.cancel')}
        </Button>
        <Button onClick={() => save(withOthers(configuration, others))}>{text('ui.bench.setup.save')}</Button>
      </Group>
    </Stack>
  );
};
