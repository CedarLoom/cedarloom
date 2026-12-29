import {
  type JsonValue,
  REVIEW_CHOICES,
  reviewChoice,
  reviewWrites,
  type SettingField,
  type SettingsRead,
} from '@cedarloom/core';
import { NativeSelect } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useId } from 'react';
import type { Api } from './api.ts';
import { ChangeBar, type Said, useAskedChange } from './asked-change.tsx';
import { BackLink } from './back-link.tsx';
import { OriginText } from './setting-origin.tsx';
import { text } from './message.ts';
import { inOrder, saveSetting } from './setting-change.tsx';
import { SettingLine, SettingParts } from './setting-line.tsx';
import { SettingName } from './setting-name.tsx';

const choiceText = (choice: JsonValue | undefined): string =>
  text('ui.settings.reviews.choice', { choice: typeof choice === 'string' ? choice : 'custom' });

const saidText = ({ value, undo, isAsked }: Said): string =>
  text('ui.settings.reviews.said', {
    said: isAsked ? 'asked' : 'saved',
    undo: String(undo),
    choice: choiceText(value),
  });

// The choice as a setting that is asked about, whose write sets the settings that hold it.
const useReviewChoice = (client: Api, read: SettingsRead) => {
  const queries = useQueryClient();
  const field: SettingField = {
    path: ['flow'],
    scope: 'user',
    node: {},
    value: reviewChoice(read.values.user['flow']),
    hidden: false,
    effects: read.schema.properties?.['flow']?.['x-effect'] ?? [],
    resolved: undefined,
  };
  return useAskedChange(client, field, {
    heldIn: ({ user }) => reviewChoice(user['flow']),
    write: (_over, picked, { user }) => {
      const choice = REVIEW_CHOICES.find((one) => one === picked);
      const writes = choice === undefined ? [] : reviewWrites(user['flow'], choice);
      return inOrder(writes, ({ key, value }) =>
        saveSetting(client, queries, { path: ['flow', key], scope: 'user', value }),
      );
    },
  });
};

/** Which tickets a second agent reviews, as one choice the user config's `flow.default` and `flow.select` hold; settings of one's own that pick the flow show as custom and stay. */
export const ReviewSetting = ({ client, read }: { client: Api; read: SettingsRead }): ReactNode => {
  const id = useId();
  const change = useReviewChoice(client, read);
  const isCustom = change.value === 'custom';
  return (
    <SettingLine headedBy={`${id}-title`}>
      <SettingParts
        name={<SettingName id={id} title={text('ui.settings.reviews')} settingKey={null} />}
        about={text('ui.settings.reviews.about')}
        state={
          <>
            <OriginText from={change.value === 'none' ? 'default' : 'here'} />
            <ChangeBar
              change={change}
              name={text('ui.settings.reviews')}
              words={saidText}
              hint={text('ui.settings.reviews.hint', { custom: String(isCustom) })}
            />
          </>
        }
        back={
          // `none` writes no setting of its own.
          !isCustom &&
          change.value !== 'none' && (
            <BackLink
              name={text('ui.settings.reviews')}
              back={{ origin: 'default', value: choiceText('none') }}
              disabled={change.busy}
              onClick={() => change.start('none')}
            />
          )
        }
      >
        <NativeSelect
          size="xs"
          aria-labelledby={`${id}-title`}
          disabled={isCustom || change.busy}
          value={typeof change.value === 'string' ? change.value : 'custom'}
          data={[...REVIEW_CHOICES, ...(isCustom ? ['custom'] : [])].map((choice) => ({
            value: choice,
            label: choiceText(choice),
          }))}
          onChange={(event) => {
            // Not every browser focuses a control that is clicked, and the focus comes back to where the question began.
            event.currentTarget.focus();
            change.start(event.currentTarget.value);
          }}
        />
      </SettingParts>
    </SettingLine>
  );
};
