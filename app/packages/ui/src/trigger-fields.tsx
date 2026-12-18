import { Button, Collapse, Group, MultiSelect, Select, Stack, TagsInput, Text, TextInput } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import { language, text } from './message.ts';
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

/** One field per filter field the event declares: a pick from the names `optionsOf` lists for it, else free names. */
export const FilterFields = ({
  draft,
  busy,
  patch,
  event,
  optionsOf,
}: FieldProps & {
  event: TriggerEvent;
  optionsOf: (key: string, values: string) => readonly string[] | null;
}): ReactNode =>
  event.filter.map((field) => {
    const value = draft.filter[field.key] ?? [];
    const common = {
      name: field.key,
      label: text(field.values === 'labels' ? 'ui.triggers.field.labels' : 'ui.triggers.field.branches'),
      value,
      required: field.required,
      disabled: busy,
      onChange: (names: string[]) => patch({ filter: { ...draft.filter, [field.key]: names } }),
    };
    const options = optionsOf(field.key, field.values);
    return options !== null ? (
      <MultiSelect key={field.key} {...common} data={[...new Set([...options, ...value])]} searchable />
    ) : (
      <TagsInput key={field.key} {...common} description={text('ui.triggers.field.names-hint')} />
    );
  });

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
