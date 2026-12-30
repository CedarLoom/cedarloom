import { type ChoiceRisk, reviewChoice, type SettingField, settingFields, type SettingsRead } from '@cedarloom/core';
import { Button, Stack } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { BranchRules } from './branch-rules.tsx';
import { text } from './message.ts';
import { REVIEW_STEPS, stepOf } from './review-cells.ts';
import { ReviewSetting, reviewsFrom, useReviewChoice } from './review-setting.tsx';
import { ReviewSteps, StepLines, userGates } from './review-steps.tsx';
import { saveSetting } from './setting-change.tsx';
import { SettingLines } from './setting-line.tsx';
import { TriggersLink } from './settings-form.tsx';

interface GroupProps {
  client: Api;
  read: SettingsRead;
  /** The risks whose tickets can run a flow with a review. */
  reviewed: readonly ChoiceRisk[];
  /** The settings whose rows show. */
  fields: readonly SettingField[];
  /** The key the address names. */
  current: string | undefined;
}

const keyOf = ({ path }: SettingField): string => path.join('.');

/** Whether the setting is one of a step of the review, whose row is the step's. */
export const isOfStep = (field: SettingField): boolean => stepOf(keyOf(field)) !== null;

// The steps of the review as the user config sets them, `choice` being from which risk up a second agent reviews.
const useSteps = ({ client, read, reviewed, fields, current }: GroupProps, choice: ReturnType<typeof reviewsFrom>) => {
  const queries = useQueryClient();
  return {
    client,
    place: {
      scope: 'user' as const,
      save: (write: Pick<Parameters<typeof saveSetting>[2], 'path' | 'value'>) =>
        saveSetting(client, queries, { ...write, scope: 'user' }),
    },
    gates: userGates(settingFields(read, 'user')),
    shown: new Set(fields.map(keyOf)),
    current,
    reviewed,
    from: choice === 'never' ? null : choice,
  };
};

/** The rows of the steps that `fields` holds a setting of, nothing where it holds none. */
export const StepRows = (props: GroupProps): ReactNode => (
  <StepLines {...useSteps(props, reviewsFrom(reviewChoice(props.read.values.user['flow'])))} steps={REVIEW_STEPS} />
);

/** The review and merging of the user config: from which risk up a second agent reviews, the steps around that review, the other rows and the table of the branch rules. */
export const ReviewGroup = ({
  repos,
  rowsOf,
  ...props
}: GroupProps & {
  /** The watched repositories, whose branch rules the table can show. */
  repos: readonly string[];
  rowsOf: (fields: readonly SettingField[]) => ReactNode;
}): ReactNode => {
  const { client, read, fields } = props;
  const change = useReviewChoice(client, read);
  const from = reviewsFrom(change.value);
  const steps = useSteps(props, from);
  const rules = fields.filter(({ path }) => path[0] === 'branchRules');
  return (
    <Stack gap="md">
      <SettingLines>
        <ReviewSetting change={change} />
      </SettingLines>
      <ReviewSteps
        {...steps}
        set={
          // Settings of one's own that pick the flow stay as they are.
          from !== null && (
            <Button size="xs" variant="default" disabled={change.busy} onClick={() => change.start('high')}>
              {text('ui.settings.steps.set')}
            </Button>
          )
        }
      />
      {rowsOf(fields.filter((field) => !isOfStep(field) && !rules.includes(field)))}
      <TriggersLink />
      <BranchRules client={client} repos={repos}>
        {rowsOf(rules)}
      </BranchRules>
    </Stack>
  );
};
