import {
  type JsonValue,
  REVIEW_CHOICES,
  reviewChoice,
  reviewWrites,
  type SettingField,
  type SettingsRead,
} from '@cedarloom/core';
import { Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useId } from 'react';
import { SteadyLine } from './action-lines.tsx';
import type { Api } from './api.ts';
import { type AskedChange, AskedChangeQuestion, ChangeBar, type Said, useAskedChange } from './asked-change.tsx';
import { BackLink } from './back-link.tsx';
import type { From } from './review-cells.ts';
import { fromStops, fromText } from './review-text.ts';
import { text } from './message.ts';
import { inOrder, saveSetting } from './setting-change.tsx';
import { SettingLine, SettingParts } from './setting-line.tsx';
import { SettingName } from './setting-name.tsx';
import { AskedValues } from './setting-question.tsx';
import { loosening } from './setting-rank.ts';
import { StopSlider } from './stop-slider.tsx';

/** From which risk up a second agent reviews tickets by the value `held` of the choice; null where settings of one's own pick the flow. */
export const reviewsFrom = (held: JsonValue | undefined): From | null =>
  REVIEW_CHOICES.find((one) => one === held) ?? null;

const saidText = ({ value, undo, isAsked }: Said): string =>
  text('ui.settings.steps.said', {
    said: isAsked ? 'asked' : 'saved',
    undo: String(undo),
    name: text('ui.settings.reviews'),
    value: fromText(reviewsFrom(value)),
  });

/** The choice as a setting that is asked about, whose write sets the settings that hold it. */
export const useReviewChoice = (client: Api, read: SettingsRead): AskedChange => {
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
    // The choice over flow.default and flow.select.
    rate: (from, to) => loosening({ path: ['flow', 'reviews'], effects: field.effects }, from, to),
    heldIn: ({ user }) => reviewChoice(user['flow']),
    write: (_over, picked, { user }) => {
      const choice = reviewsFrom(picked);
      const writes = choice === null ? [] : reviewWrites(user['flow'], choice);
      return inOrder(writes, ({ key, value }) =>
        saveSetting(client, queries, { path: ['flow', key], scope: 'user', value }),
      );
    },
  });
};

const ORIGINS = ['default', 'here'] as const;
const originText = (origin: (typeof ORIGINS)[number]): string =>
  text('ui.setting.origin', { origin, owner: '', looser: 'false', standing: 'none' });

// Where the choice comes from, what it sets, and what its last change came to.
const State = ({ change, from }: { change: AskedChange; from: From | null }): ReactNode => (
  <>
    {/* The hint stands beside it, so another origin moves nothing. */}
    <Text size="xs" c="dimmed" component="span">
      <SteadyLine shown={originText(from === 'never' ? 'default' : 'here')} all={ORIGINS.map(originText)} />
    </Text>
    <ChangeBar
      change={change}
      name={text('ui.settings.reviews')}
      words={saidText}
      hint={text('ui.settings.reviews.hint', { custom: String(from === null) })}
    />
  </>
);

/**
 * From which risk up a second agent reviews tickets, as one slider over the user config's `flow.default` and `flow.select`; settings
 * of one's own that pick the flow show as custom and stay.
 */
export const ReviewSetting = ({ change }: { change: AskedChange }): ReactNode => {
  const id = useId();
  const from = reviewsFrom(change.value);
  const asked = change.asked === null ? null : reviewsFrom(change.asked.value);
  const name = text('ui.settings.reviews');
  const values = asked !== null && <AskedValues from={fromText(from)} to={[fromText(asked)]} />;
  return (
    <SettingLine headedBy={`${id}-title`}>
      <SettingParts
        name={<SettingName id={id} title={name} settingKey={null} />}
        about={<span id={`${id}-about`}>{text('ui.settings.reviews.about')}</span>}
        state={<State change={change} from={from} />}
        question={
          asked !== null && (
            <AskedChangeQuestion key={asked} change={change} words={saidText} values={values} staysOut />
          )
        }
        back={
          // Never writes no setting of its own; the link keeps its room, as it may take a line on a phone.
          <span style={{ visibility: from === null || from === 'never' ? 'hidden' : undefined }}>
            <BackLink
              name={name}
              back={{ origin: 'default', value: fromText('never') }}
              disabled={change.busy}
              onClick={() => change.start('never')}
            />
          </span>
        }
      >
        <StopSlider
          startsAt
          headedBy={`${id}-title`}
          describedBy={`${id}-about`}
          stops={fromStops()}
          value={from}
          asked={asked}
          disabled={from === null || change.saving.sending}
          pick={(next) => (next === from ? change.asked !== null && change.cancel() : change.start(next, true))}
        />
      </SettingParts>
    </SettingLine>
  );
};
