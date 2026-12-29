import './role-select.css';
import {
  type AgentSetup,
  ChoiceRisk,
  isPerRisk,
  type JsonValue,
  modelAt,
  ModelGrade,
  modelOffers,
  type ModelRole,
  type RoleCandidate,
  sameSaved,
  takesEffort,
  withModelAt,
} from '@cedarloom/core';
import { Checkbox, NativeSelect, Stack } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import { text } from './message.ts';
import { valueText } from './role-effect.tsx';
import { valueAt } from './setting-rows.ts';

const RISK_ROLES: ReadonlySet<ModelRole> = new Set(['build', 'review', 'verify']);

// The models the CLIs of `agents` name, at the effort a new candidate starts with.
const modelsOf = ({ knownModels }: AgentSetup, agents: readonly string[]): RoleCandidate[] =>
  agents.flatMap((agent) =>
    (knownModels[agent] ?? []).map((model) => ({ agent, model, effort: takesEffort(agent) ? 'medium' : null })),
  );

// The grade first, as a narrow pick cuts the end.
const offerText = (value: JsonValue): string => {
  if (value === 'wait') return text('ui.agents.form', { form: 'wait' });
  const grade = valueAt(value, ['grade']) ?? value;
  if (typeof grade !== 'string') return valueText(value);
  const efforts = [valueAt(value, ['effort']) ?? []].flat();
  return [
    text('ui.model.grade-name', { grade }),
    ...(efforts.length > 0 ? [efforts.map(String).join(' – ')] : []),
  ].join(', ');
};

const isWord = (value: JsonValue): boolean => typeof value === 'string';
const isGrade = (value: JsonValue): boolean => ModelGrade.safeParse(value).success;

const itemOf = (value: JsonValue) => ({ value: JSON.stringify(value), label: offerText(value) });

// One pick among the grades and models of `offers`, with `value` itself where it is none of them, such as a list of several
// models; `none` names no value where that can be picked.
const ModelSelect = ({
  naming,
  value,
  offers,
  none,
  disabled,
  pick,
}: {
  naming: { label: string } | { 'aria-labelledby': string };
  value: JsonValue | undefined;
  offers: readonly JsonValue[];
  none: string | null;
  disabled: boolean;
  pick: (value: JsonValue) => void;
}): ReactNode => {
  const offered = value === undefined ? undefined : offers.find((one) => sameSaved(one, value));
  const groups = [
    { group: text('ui.agents.grade'), items: offers.filter(isGrade).map(itemOf) },
    { group: text('ui.agents.model'), items: offers.filter((one) => !isWord(one)).map(itemOf) },
  ];
  return (
    <NativeSelect
      {...naming}
      disabled={disabled}
      value={value === undefined ? '' : JSON.stringify(offered ?? value)}
      data={[
        ...(none === null ? [] : [{ value: '', label: none }]),
        ...(value === undefined || offered !== undefined ? [] : [itemOf(value)]),
        ...offers.filter((one) => isWord(one) && !isGrade(one)).map(itemOf),
        ...groups.filter(({ items }) => items.length > 0),
      ]}
      onChange={({ currentTarget }) => pick(currentTarget.value === '' ? null : JSON.parse(currentTarget.value))}
    />
  );
};

interface RoleSelectProps {
  role: ModelRole;
  setup: AgentSetup;
  /** The agents whose models are offered. */
  agents: readonly string[];
  /** The OpenCode provider ids that extensions serve on this machine. */
  servers: readonly string[];
  held: JsonValue | undefined;
  /** What applies without the layer's value. */
  inherited: JsonValue | undefined;
  headedBy: string;
  disabled: boolean;
  /** Writes the role's value; null removes it. */
  start: (value: JsonValue) => void;
}

// The picks of a role: one for each risk, or with `split` false one for all.
const Picks = ({
  role,
  setup,
  agents,
  servers,
  held,
  inherited,
  headedBy,
  disabled,
  start,
  split,
}: RoleSelectProps & { split: boolean }): ReactNode => {
  const models = modelsOf(setup, agents);
  const none = text(role === 'verify' ? 'ui.agents.as-review' : 'ui.settings.none');
  const noneOf = (applies: JsonValue | undefined): string | null => (applies === undefined ? none : null);
  if (!split)
    return (
      <div className="role-model">
        <ModelSelect
          naming={{ 'aria-labelledby': headedBy }}
          value={held ?? inherited}
          offers={modelOffers(role, models, servers, null)}
          none={noneOf(inherited)}
          disabled={disabled}
          pick={(value) => start(inherited !== undefined && sameSaved(value, inherited) ? null : value)}
        />
      </div>
    );
  return (
    <div className="role-risks">
      {ChoiceRisk.options.map((risk) => (
        <ModelSelect
          key={risk}
          naming={{ label: text('ui.agents.risk', { risk }) }}
          value={modelAt(held, inherited, risk)}
          offers={modelOffers(role, models, servers, risk)}
          none={noneOf(modelAt(undefined, inherited, risk))}
          disabled={disabled}
          pick={(value) => start(withModelAt(held, inherited, risk, value))}
        />
      ))}
    </div>
  );
};

/**
 * The model of a role, or one per risk where the role allows it: a pick is written at once, but for "Different per risk", which
 * writes nothing until a risk gets another model. A risk is offered only what can run there.
 */
export const RoleSelect = (props: RoleSelectProps): ReactNode => {
  const { role, held, inherited, disabled, start } = props;
  const [split, setSplit] = useState(false);
  const differs = isPerRisk(held ?? inherited);
  const toggle = (next: boolean): void => {
    setSplit(next);
    // One model again is the critical one's, so no risk gets a weaker one.
    if (!next && differs) start(modelAt(held, inherited, 'critical') ?? null);
  };
  return (
    <Stack gap="xs">
      <Picks {...props} split={split || differs} />
      {RISK_ROLES.has(role) && (
        <Checkbox
          size="sm"
          label={text('ui.agents.per-risk')}
          checked={split || differs}
          disabled={disabled}
          onChange={({ currentTarget }) => toggle(currentTarget.checked)}
        />
      )}
    </Stack>
  );
};
