import {
  addCandidate,
  type AgentSetup,
  ChoiceRisk,
  type ClassChoice,
  formsOf,
  type ModelChoice,
  ModelGrade,
  type ModelRole,
  type RoleCandidate,
  switchedChoice,
} from '@cedarloom/core';
import { Button, Code, Fieldset, Group, NativeSelect, Stack, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import { text } from './message.ts';
import { RiskMeaning } from './risk-meaning.tsx';
import { CandidateList, EffortSelect } from './role-candidates.tsx';
import { valueText } from './role-effect.tsx';

/** What the controls of one value share. */
export interface ChoiceContext {
  role: ModelRole;
  setup: AgentSetup;
  /** The grade and candidates in effect, which a new form starts with. */
  start: { grade: ModelGrade; candidates: RoleCandidate[] };
  /** The `cedarloom config set` command that writes the value, for what stays as written in it. */
  command: string;
  disabled: boolean;
}

interface ListProps {
  id: string;
  context: ChoiceContext;
  candidates: RoleCandidate[];
  onChange: (next: RoleCandidate[]) => void;
}

// An ordered candidate list with its add button; the fallback takes one candidate.
const Candidates = ({ id, context, candidates, onChange }: ListProps): ReactNode => {
  const { role, setup, disabled } = context;
  const only = role === 'fableFallback';
  return (
    <Stack gap="xs" align="flex-start">
      {candidates.length > 1 && (
        <Text size="xs" c="dimmed">
          {text('ui.agents.order-hint')}
        </Text>
      )}
      <CandidateList
        idPrefix={id}
        candidates={candidates}
        agents={setup.agents}
        knownModels={setup.knownModels}
        disabled={disabled}
        only={only}
        onChange={onChange}
      />
      {!only && (
        <Button
          size="xs"
          variant="default"
          disabled={disabled}
          onClick={() => onChange(addCandidate(candidates, setup.agents, setup.knownModels))}
        >
          {text('ui.agents.add-agent')}
        </Button>
      )}
    </Stack>
  );
};

type GradeChoice = Extract<ClassChoice, { form: 'grade' }>;

const Grade = ({
  choice,
  disabled,
  onChange,
}: {
  choice: GradeChoice;
  disabled: boolean;
  onChange: (next: GradeChoice) => void;
}): ReactNode => (
  <Group gap="xs">
    <NativeSelect
      label={text('ui.agents.grade')}
      size="xs"
      w={130}
      disabled={disabled}
      data={[...ModelGrade.options]}
      value={choice.grade}
      onChange={(event) => onChange({ ...choice, grade: ModelGrade.parse(event.currentTarget.value) })}
    />
    <EffortSelect disabled={disabled} value={choice.effort} change={(effort) => onChange({ ...choice, effort })} />
  </Group>
);

type ReviewersChoice = Extract<ClassChoice, { form: 'reviewers' }>;

// Each reviewer of a review list; a command or a grade stays as written.
const Reviewers = ({
  id,
  context,
  choice,
  onChange,
}: {
  id: string;
  context: ChoiceContext;
  choice: ReviewersChoice;
  onChange: (next: ReviewersChoice) => void;
}): ReactNode => (
  <Stack gap="sm">
    {choice.reviewers.map((reviewer, at) => (
      <Stack gap={4} key={at}>
        <Text size="sm">{text('ui.agents.reviewer', { position: at + 1 })}</Text>
        {'kept' in reviewer ? (
          <Code block>{valueText(reviewer.kept)}</Code>
        ) : (
          <Candidates
            id={`${id}-${at}`}
            context={context}
            candidates={reviewer.candidates}
            onChange={(candidates) =>
              onChange({
                ...choice,
                reviewers: choice.reviewers.map((one, index) => (index === at ? { candidates } : one)),
              })
            }
          />
        )}
      </Stack>
    ))}
    {choice.reviewers.some((reviewer) => 'kept' in reviewer) && (
      <Stack gap={4}>
        <Text size="sm">{text('ui.agents.kept')}</Text>
        <Code block>{context.command}</Code>
      </Stack>
    )}
  </Stack>
);

const Fields = ({
  id,
  context,
  choice,
  onChange,
}: {
  id: string;
  context: ChoiceContext;
  choice: ModelChoice;
  onChange: (next: ModelChoice) => void;
}): ReactNode => {
  switch (choice.form) {
    case 'models':
      return (
        <Candidates
          id={id}
          context={context}
          candidates={choice.candidates}
          onChange={(candidates) => onChange({ ...choice, candidates })}
        />
      );
    case 'grade':
      return <Grade choice={choice} disabled={context.disabled} onChange={onChange} />;
    case 'reviewers':
      return <Reviewers id={id} context={context} choice={choice} onChange={onChange} />;
    case 'classes':
      return (
        <Stack gap="sm">
          {ChoiceRisk.options.map((risk) => (
            <Fieldset key={risk} legend={text('ui.agents.risk', { risk })}>
              <RiskMeaning risk={risk} />
              <ChoiceEditor
                id={`${id}-${risk}`}
                label={text('ui.agents.form-of', { risk: text('ui.agents.risk', { risk }) })}
                context={context}
                choice={choice.classes[risk]}
                perClass
                onChange={(next) => {
                  // A class offers no other form.
                  if (next.form === 'wait' || next.form === 'classes') return;
                  onChange({ ...choice, classes: { ...choice.classes, [risk]: next } });
                }}
              />
            </Fieldset>
          ))}
        </Stack>
      );
    default:
      return null;
  }
};

/**
 * The form of one value and its fields. A risk class (`perClass`) may stay unset beside the others; a whole value is
 * unset only while the layer holds none.
 */
export const ChoiceEditor = ({
  id,
  label,
  context,
  choice,
  perClass = false,
  onChange,
}: {
  id: string;
  label: string;
  context: ChoiceContext;
  choice: ModelChoice;
  perClass?: boolean;
  onChange: (next: ModelChoice) => void;
}): ReactNode => {
  const { role, start, disabled } = context;
  const forms = formsOf(role, perClass);
  const offered: ModelChoice['form'][] = perClass || choice.form === 'unset' ? ['unset', ...forms] : forms;
  return (
    <Stack gap="xs">
      <NativeSelect
        label={label}
        size="xs"
        maw={260}
        disabled={disabled}
        data={offered.map((form) => ({
          value: form,
          label: text('ui.agents.form', {
            form: form === 'models' && role === 'fableFallback' ? 'one' : form,
          }),
        }))}
        value={choice.form}
        onChange={(event) => {
          const form = offered.find((one) => one === event.currentTarget.value);
          if (form !== undefined) onChange(switchedChoice(role, choice, form, start));
        }}
      />
      <Fields id={id} context={context} choice={choice} onChange={onChange} />
    </Stack>
  );
};
