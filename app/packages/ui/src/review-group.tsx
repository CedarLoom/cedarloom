import { type SettingField, settingFields, type SettingsRead } from '@cedarloom/core';
import { Button, Stack } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, use } from 'react';
import type { Api } from './api.ts';
import { text } from './message.ts';
import { OverridesContext } from './overridden.tsx';
import { gateOf } from './review-cells.ts';
import { ReviewSetting, reviewsFrom, useReviewChoice } from './review-setting.tsx';
import { type GatePlace, RareSteps, ReviewSteps, userGates } from './review-steps.tsx';
import { saveSetting } from './setting-change.tsx';
import { SettingLines } from './setting-line.tsx';
import { reviewedNow } from './setting-rows.ts';
import type { Frame } from './settings-form.tsx';

const RULES = 'flow.select';
const keyOf = ({ path }: SettingField): string => path.join('.');
const isRule = (field: SettingField): boolean => keyOf(field) === RULES;

/** The flow group of the user config: from which risk up a second agent reviews, the steps around that review, the other rows, and folded away the gate alone and the rules that pick flows, which grow as a stop writes one. */
export const ReviewGroup = ({
  client,
  read,
  fields,
  rowsOf,
  ...shown
}: { client: Api; read: SettingsRead } & Parameters<Frame>[0]): ReactNode => {
  const queries = useQueryClient();
  const change = useReviewChoice(client, read);
  const reviewed = reviewedNow(read, use(OverridesContext));
  const from = reviewsFrom(change.value);
  const place: GatePlace = {
    scope: 'user',
    save: (write) => saveSetting(client, queries, { ...write, scope: 'user' }),
  };
  const steps = {
    client,
    place,
    gates: userGates(settingFields(read, 'user')),
    shown: new Set(fields.map(keyOf)),
    current: shown.current,
    reviewed,
    from: from === 'never' ? null : from,
  };
  const others = fields.filter((field) => gateOf(keyOf(field)) === null);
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
      {rowsOf(others.filter((field) => !isRule(field)))}
      <RareSteps
        {...steps}
        forceOpen={shown.forceOpen}
        startOpen={from === null || shown.current === RULES}
        rules={rowsOf(others.filter(isRule))}
      />
    </Stack>
  );
};
