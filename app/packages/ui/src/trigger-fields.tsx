import { addCandidate, KnownAgent } from '@cedarloom/core';
import { Button, Collapse, Group, MultiSelect, Select, Stack, TagsInput, Text, TextInput } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { cloneQuery, configKey } from './config-clone.ts';
import { dataOf, Failed, useAnswer, useFailureOf } from './load.tsx';
import { language, text } from './message.ts';
import type { MessagePlaceholders } from './messages/catalog.ts';
import { CandidateList } from './role-candidates.tsx';
import type { TriggerDraft, TriggerEvent } from './trigger-draft.ts';
import {
  HOUR_STEPS,
  MONTH_DAYS,
  ordinal,
  REPEATS,
  type Repeat,
  type ScheduleParts,
  scheduleAt,
  scheduleParts,
  WEEKDAYS,
} from './trigger-schedule.ts';

/** What every field group of the trigger form gets. */
export interface FieldProps {
  draft: TriggerDraft;
  busy: boolean;
  patch: (update: Partial<TriggerDraft>) => void;
}

const isRepeat = (value: string | null): value is Repeat => REPEATS.some((r) => r === value);
// The weekday's name in the page's language, from a Monday.
const weekdayName = (index: number): string =>
  new Intl.DateTimeFormat(language, { weekday: 'long', timeZone: 'UTC' }).format(Date.UTC(2024, 0, 1 + index));

const ScheduleDay = ({ parts, busy, set }: { parts: ScheduleParts; busy: boolean; set: SetParts }): ReactNode => {
  if (parts.repeat === 'weekly' || parts.repeat === 'biweekly') {
    return (
      <Select
        label={text('ui.triggers.field.weekday')}
        data={WEEKDAYS.map((d, i) => ({ value: d, label: weekdayName(i) }))}
        value={parts.day}
        allowDeselect={false}
        disabled={busy}
        onChange={(v) => v !== null && set({ day: v })}
      />
    );
  }
  if (parts.repeat !== 'monthly') return null;
  return (
    <Select
      label={text('ui.triggers.field.day-of-month')}
      data={MONTH_DAYS.map((n) => ({ value: String(n), label: ordinal(n) }))}
      value={String(parts.date)}
      allowDeselect={false}
      disabled={busy}
      onChange={(v) => v !== null && set({ date: Number(v) })}
    />
  );
};

type SetParts = (update: Partial<ScheduleParts>) => void;

/** A schedule's repeat, and its hour step or its time and day. */
export const ScheduleFields = ({ draft, busy, patch }: FieldProps): ReactNode => {
  const parts = scheduleParts(draft.at);
  const set: SetParts = (update) => patch({ at: scheduleAt({ ...parts, ...update }) });
  return (
    <Group grow align="flex-start">
      <Select
        label={text('ui.triggers.field.repeat')}
        data={REPEATS.map((r) => ({ value: r, label: text(`ui.triggers.repeat.${r}`) }))}
        value={parts.repeat}
        allowDeselect={false}
        disabled={busy}
        onChange={(v) => isRepeat(v) && set({ repeat: v })}
      />
      {parts.repeat === 'hours' ? (
        <Select
          label={text('ui.triggers.field.every')}
          data={[...HOUR_STEPS]}
          value={parts.every}
          allowDeselect={false}
          disabled={busy}
          onChange={(v) => v !== null && set({ every: v })}
        />
      ) : (
        <TextInput
          type="time"
          label={text('ui.triggers.field.time')}
          value={parts.time}
          disabled={busy}
          onChange={(e) => e.currentTarget.value !== '' && set({ time: e.currentTarget.value })}
        />
      )}
      <ScheduleDay parts={parts} busy={busy} set={set} />
    </Group>
  );
};

/** The time zone of a schedule and of active hours; empty for the watcher machine's own. */
export const TimezoneField = ({ draft, busy, patch }: FieldProps): ReactNode => (
  <Select
    label={text('ui.triggers.field.timezone')}
    placeholder={text('ui.triggers.field.timezone-machine')}
    data={[
      ...new Set(['UTC', ...Intl.supportedValuesOf('timeZone'), ...(draft.timezone === '' ? [] : [draft.timezone])]),
    ]}
    value={draft.timezone === '' ? null : draft.timezone}
    searchable
    clearable
    limit={50}
    disabled={busy}
    onChange={(v) => patch({ timezone: v ?? '' })}
  />
);

type Filter = TriggerEvent['filter'][number];

// The label of each filter key the catalog declares; a key without one shows as itself.
const FILTER_LABELS: Record<string, keyof MessagePlaceholders> = {
  labels: 'ui.triggers.field.labels',
  branches: 'ui.triggers.field.branches',
  authors: 'ui.triggers.field.authors',
  assignees: 'ui.triggers.field.assignees',
  reviewers: 'ui.triggers.field.reviewers',
  states: 'ui.triggers.field.states',
  statuses: 'ui.triggers.field.statuses',
  workflows: 'ui.triggers.field.workflows',
  conclusions: 'ui.triggers.field.conclusions',
  templates: 'ui.triggers.field.templates',
  outcomes: 'ui.triggers.field.outcomes',
  query: 'ui.triggers.field.query',
};

const FilterField = ({
  draft,
  busy,
  patch,
  field,
  options,
}: FieldProps & { field: Filter; options: readonly string[] | null }): ReactNode => {
  const value = draft.filter[field.key] ?? [];
  const set = (names: string[]) => patch({ filter: { ...draft.filter, [field.key]: names } });
  const id = FILTER_LABELS[field.key];
  const common = {
    name: field.key,
    label: id === undefined ? field.key : text(id),
    required: field.required,
    disabled: busy,
  };
  // A query is one search, not a list of names.
  if (field.values === 'query') {
    return (
      <TextInput
        {...common}
        description={text('ui.triggers.field.query-hint')}
        value={value[0] ?? ''}
        onChange={(e) => set(e.currentTarget.value === '' ? [] : [e.currentTarget.value])}
      />
    );
  }
  return options !== null ? (
    <MultiSelect {...common} value={value} onChange={set} data={[...new Set([...options, ...value])]} searchable />
  ) : (
    <TagsInput {...common} value={value} onChange={set} description={text('ui.triggers.field.names-hint')} />
  );
};

/** One field per filter field the event declares: a pick from the names `optionsOf` lists for it, else free names. */
export const FilterFields = ({
  event,
  optionsOf,
  ...fields
}: FieldProps & { event: TriggerEvent; optionsOf: (field: Filter) => readonly string[] | null }): ReactNode =>
  event.filter.map((field) => <FilterField key={field.key} {...fields} field={field} options={optionsOf(field)} />);

/** A merges trigger's count of merges to the default branch since the watcher last fired it. */
export const CountField = ({ draft, busy, patch, error }: FieldProps & { error: string | undefined }): ReactNode => (
  <TextInput
    label={text('ui.triggers.field.count')}
    description={text('ui.triggers.field.count-hint')}
    placeholder="10"
    value={draft.count}
    disabled={busy}
    error={error}
    onChange={(e) => patch({ count: e.currentTarget.value })}
  />
);

/** The candidates a trigger's runs' build steps run on, in order; none runs them on the build role's. */
export const ModelsField = ({
  client,
  clone,
  draft,
  busy,
  patch,
}: FieldProps & { client: Api; clone: string | undefined }): ReactNode => {
  const { answered } = useAnswer(configKey('agents', clone), () =>
    client.GET('/api/agents', { params: { query: cloneQuery(clone) } }),
  );
  const failed = useFailureOf()(answered);
  const { agents, knownModels } = dataOf(answered) ?? { agents: KnownAgent.options, knownModels: {} };
  return (
    <Stack gap={4}>
      <Text size="sm" fw={500}>
        {text('ui.triggers.field.models')}
      </Text>
      <Text size="xs" c="dimmed">
        {text('ui.triggers.field.models-hint')}
      </Text>
      {failed !== null && <Failed message={failed} focus={false} />}
      <CandidateList
        idPrefix="trigger-models"
        candidates={draft.models}
        agents={agents}
        knownModels={knownModels}
        disabled={busy}
        onChange={(models) => patch({ models })}
      />
      <Group>
        <Button
          size="xs"
          variant="default"
          disabled={busy}
          onClick={() => patch({ models: addCandidate(draft.models, agents, knownModels) })}
        >
          {text('ui.triggers.models.add')}
        </Button>
      </Group>
    </Stack>
  );
};

/** A precheck: the program and its arguments the watcher runs in the clone before a run starts; the user config alone sets it. */
export const PrecheckField = ({ draft, busy, patch }: FieldProps): ReactNode => (
  <TagsInput
    label={text('ui.triggers.field.precheck')}
    description={text('ui.triggers.field.precheck-hint')}
    value={draft.precheck}
    // Each tag one argument as typed: repeated flags and commas kept.
    allowDuplicates
    splitChars={[]}
    disabled={busy}
    onChange={(precheck) => patch({ precheck })}
  />
);

/** The hours a trigger may fire in, the one field a default trigger takes beside its switch. */
export const ActiveHoursField = ({ draft, busy, patch }: FieldProps): ReactNode => (
  <TextInput
    label={text('ui.triggers.field.active-hours')}
    placeholder="08:00-20:00"
    value={draft.activeHours}
    disabled={busy}
    onChange={(e) => patch({ activeHours: e.currentTarget.value })}
  />
);

type LimitsProps = FieldProps & { error: string | undefined; withTimezone: boolean };

const LimitsBody = ({ draft, busy, patch, error, withTimezone }: LimitsProps): ReactNode => (
  <Stack gap="sm">
    <Group grow align="flex-start">
      <ActiveHoursField draft={draft} busy={busy} patch={patch} />
      {withTimezone && <TimezoneField draft={draft} busy={busy} patch={patch} />}
    </Group>
    <Group grow align="flex-start">
      <TextInput
        label={text('ui.triggers.field.runs')}
        placeholder="1"
        value={draft.runs}
        disabled={busy}
        error={error}
        onChange={(e) => patch({ runs: e.currentTarget.value })}
      />
      <TextInput
        label={text('ui.triggers.field.minutes')}
        placeholder="60"
        value={draft.minutes}
        disabled={busy}
        error={error !== undefined}
        onChange={(e) => patch({ minutes: e.currentTarget.value })}
      />
    </Group>
  </Stack>
);

/** Active hours, run limits and, where the schedule does not show it, the time zone, under a disclosure. */
export const LimitsFields = (props: LimitsProps): ReactNode => {
  const { draft, error } = props;
  const [open, setOpen] = useState(
    draft.activeHours !== '' || draft.runs !== '' || draft.minutes !== '' || draft.timezone !== '',
  );
  const shown = open || error !== undefined;
  return (
    <Stack gap={4}>
      <Group>
        <Button variant="subtle" size="compact-sm" aria-expanded={shown} onClick={() => setOpen(!shown)}>
          {text('ui.triggers.limits')}
        </Button>
      </Group>
      <Collapse expanded={shown}>
        <LimitsBody {...props} />
      </Collapse>
      {!shown && (
        <Text size="xs" c="dimmed">
          {text('ui.triggers.limits-hint')}
        </Text>
      )}
    </Stack>
  );
};
