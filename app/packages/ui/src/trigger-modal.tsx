import type { ConfigScope } from '@cedarloom/core';
import { Button, Group, Modal, NativeSelect, Select, Stack, Switch, Text, TextInput } from '@mantine/core';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { cloneQuery } from './config-clone.ts';
import { dataOf, Failed, useAnswer } from './load.tsx';
import { text } from './message.ts';
import { type DraftField, type TriggerDraft, type TriggerEvent, withEvent } from './trigger-draft.ts';
import { type FieldProps, FilterFields, LimitsFields, ScheduleFields, TimezoneField } from './trigger-fields.tsx';

/** A check of the draft that failed, on the field it belongs to. */
export type FieldError = { field: DraftField; message: string };

interface ModalProps {
  client: Api;
  clone: string | undefined;
  draft: TriggerDraft | null;
  // The time a project override narrows from: the trigger's own.
  baseAt: string;
  hasClone: boolean;
  busy: boolean;
  error: FieldError | null;
  onChange: (next: TriggerDraft) => void;
  onScope: (next: ConfigScope) => void;
  onClose: () => void;
  onSave: () => void;
}

const isScope = (value: string): value is ConfigScope => value === 'user' || value === 'local' || value === 'project';
const errorOn = (error: FieldError | null, field: DraftField): string | undefined =>
  error?.field === field ? error.message : undefined;

const IdentityFields = ({
  draft,
  hasClone,
  busy,
  patch,
  onScope,
  error,
}: FieldProps & { hasClone: boolean; onScope: (next: ConfigScope) => void; error: string | undefined }): ReactNode => {
  const scopes = draft.isNew
    ? ['user', ...(hasClone ? ['local'] : [])]
    : ['user', ...(hasClone ? ['local', 'project'] : [])];
  const isProject = draft.scope === 'project';
  return (
    <>
      <Group grow align="flex-start">
        <TextInput
          label={text('ui.triggers.field.name')}
          placeholder="nightly-review"
          value={draft.name}
          disabled={!draft.isNew || busy}
          error={error}
          onChange={(e) => patch({ name: e.currentTarget.value })}
          required
        />
        <NativeSelect
          label={text('ui.triggers.field.scope')}
          data={scopes}
          value={draft.scope}
          disabled={busy}
          onChange={(e) => {
            const next = e.currentTarget.value;
            if (isScope(next)) onScope(next);
          }}
        />
      </Group>
      <Switch
        label={text(isProject ? 'ui.triggers.field.project-disable' : 'ui.triggers.field.enabled')}
        checked={isProject ? !draft.enabled : draft.enabled}
        disabled={busy}
        onChange={(e) => patch({ enabled: isProject ? !e.currentTarget.checked : e.currentTarget.checked })}
      />
    </>
  );
};

// A catalog category as a heading: pull-requests as Pull requests.
const categoryLabel = (category: string): string =>
  `${category.charAt(0).toUpperCase()}${category.slice(1).replaceAll('-', ' ')}`;

/** The event picker: grouped by category, searchable, each event with its description or why it is not reported here. */
const EventField = ({
  draft,
  busy,
  events,
  onEvent,
}: Omit<FieldProps, 'patch'> & {
  events: readonly TriggerEvent[];
  onEvent: (event: TriggerEvent) => void;
}): ReactNode => {
  const byName = new Map(events.map((e) => [e.name, e]));
  const groups = [...new Set(events.map((e) => e.category))].map((category) => ({
    group: categoryLabel(category),
    items: events
      .filter((e) => e.category === category)
      .map((e) => ({ value: e.name, label: e.name, disabled: !e.supported })),
  }));
  return (
    <Select
      label={text('ui.triggers.field.event')}
      data={groups}
      value={draft.trigger}
      searchable
      allowDeselect={false}
      nothingFoundMessage={text('ui.triggers.field.event-none')}
      description={byName.get(draft.trigger)?.description}
      disabled={busy}
      renderOption={({ option }) => {
        const event = byName.get(option.value);
        return (
          <Stack gap={0}>
            <Text size="sm">{option.label}</Text>
            <Text size="xs" c="dimmed">
              {event?.supported === false ? (event.unsupportedReason ?? '') : (event?.description ?? '')}
            </Text>
          </Stack>
        );
      }}
      onChange={(v) => {
        const event = v === null ? undefined : byName.get(v);
        if (event !== undefined) onEvent(event);
      }}
    />
  );
};

type Flow = { id: string; name?: string };

/** The flow picker, by name with the id beneath, and the step to start at, from the flow's own steps. */
const FlowFields = ({
  draft,
  busy,
  patch,
  flows,
  steps,
  error,
}: FieldProps & { flows: readonly Flow[]; steps: readonly string[]; error: string | undefined }): ReactNode => {
  const named = flows.filter((f) => f.name !== undefined);
  const known = named.some((f) => f.id === draft.template) || draft.template === '';
  const data = [
    ...named.map((f) => ({ value: f.id, label: f.name ?? f.id })),
    ...(known ? [] : [{ value: draft.template, label: draft.template }]),
  ];
  return (
    <Group grow align="flex-start">
      <Select
        label={text('ui.triggers.field.template')}
        data={data}
        value={draft.template === '' ? null : draft.template}
        description={draft.template}
        searchable
        required
        error={error}
        disabled={busy}
        renderOption={({ option }) => (
          <Stack gap={0}>
            <Text size="sm">{option.label}</Text>
            <Text size="xs" c="dimmed">
              {option.value}
            </Text>
          </Stack>
        )}
        onChange={(v) => patch({ template: v ?? '', step: '' })}
      />
      <Select
        label={text('ui.triggers.field.step')}
        placeholder={text('ui.triggers.field.step-entry')}
        data={[...new Set([...steps, ...(draft.step === '' ? [] : [draft.step])])]}
        value={draft.step === '' ? null : draft.step}
        clearable
        disabled={busy}
        onChange={(v) => patch({ step: v ?? '' })}
      />
    </Group>
  );
};

/** A project override's time: the trigger's own until the form narrows it. */
const ProjectSchedule = ({ draft, busy, patch, baseAt }: FieldProps & { baseAt: string }): ReactNode =>
  draft.at === '' ? (
    <Group>
      <Button variant="subtle" size="compact-sm" disabled={busy} onClick={() => patch({ at: baseAt })}>
        {text('ui.triggers.narrow-time')}
      </Button>
    </Group>
  ) : (
    <ScheduleFields draft={draft} busy={busy} patch={patch} />
  );

type Data = { client: Api; clone: string | undefined };

const useEvents = ({ client, clone }: Data) =>
  dataOf(
    useAnswer(['triggers', 'events', clone ?? null], () =>
      client.GET('/api/triggers/events', { params: { query: cloneQuery(clone) } }),
    ).answered,
  );

const useFlows = ({ client, clone }: Data): readonly Flow[] =>
  dataOf(
    useAnswer(['flows', 'list', clone ?? null], () =>
      client.GET('/api/flows', { params: { query: cloneQuery(clone) } }),
    ).answered,
  )?.templates ?? [];

const useSteps = ({ client, clone }: Data, id: string): readonly string[] =>
  dataOf(
    useAnswer(
      ['flows', 'show', clone ?? null, id],
      id === '' ? null : () => client.GET('/api/flows/show', { params: { query: { id, ...cloneQuery(clone) } } }),
    ).answered,
  )?.template.steps.map((s) => s.id) ?? [];

/** A definition's event, flow, and for a schedule its time and zone. */
const DefinitionFields = ({
  data,
  fields,
  events,
  error,
  onChange,
}: {
  data: Data;
  fields: FieldProps;
  events: readonly TriggerEvent[];
  error: FieldError | null;
  onChange: (next: TriggerDraft) => void;
}): ReactNode => {
  const { draft, busy } = fields;
  const flows = useFlows(data);
  const steps = useSteps(data, draft.template);
  const clock = events.find((e) => e.name === draft.trigger)?.capability === 'clock';
  return (
    <>
      <EventField draft={draft} busy={busy} events={events} onEvent={(e) => onChange(withEvent(draft, e))} />
      <FlowFields {...fields} flows={flows} steps={steps} error={errorOn(error, 'flow')} />
      {clock && <ScheduleFields {...fields} />}
      {clock && <TimezoneField {...fields} />}
    </>
  );
};

// The catalog's events, the one the draft names and whether the clock fires it, and the repository's labels.
const chosen = (catalog: { events: TriggerEvent[]; labels: string[] | null } | null, trigger: string) => {
  const events = catalog?.events ?? [];
  const event = events.find((e) => e.name === trigger);
  return { events, event, clock: event?.capability === 'clock', labels: catalog?.labels ?? null };
};

/** The form's fields: who and where, then for a definition the event and flow, then what the event declares, then limits. */
const TriggerForm = (props: ModalProps & { draft: TriggerDraft }): ReactNode => {
  const { draft, busy, error, onChange } = props;
  const fields = { draft, busy, patch: (update: Partial<TriggerDraft>) => onChange({ ...draft, ...update }) };
  const { events, event, clock, labels } = chosen(useEvents(props), draft.trigger);
  const isProject = draft.scope === 'project';
  return (
    <Stack gap="sm">
      {isProject && (
        <Text size="xs" c="dimmed">
          {text('ui.triggers.modal.project-hint')}
        </Text>
      )}
      <IdentityFields {...fields} hasClone={props.hasClone} onScope={props.onScope} error={errorOn(error, 'name')} />
      {isProject ? (
        clock && <ProjectSchedule {...fields} baseAt={props.baseAt} />
      ) : (
        <DefinitionFields data={props} fields={fields} events={events} error={error} onChange={onChange} />
      )}
      {event !== undefined && <FilterFields {...fields} event={event} labels={labels} />}
      <LimitsFields {...fields} error={errorOn(error, 'limits')} withTimezone={!clock && !isProject} />
      {error?.field === 'form' && <Failed message={error.message} focus />}
    </Stack>
  );
};

/** Modal editor for creating a flow trigger or writing a scope override via `PUT /api/triggers/:name`. */
export const TriggerModal = (props: ModalProps): ReactNode => {
  const { draft, busy, onClose, onSave } = props;
  return (
    <Modal
      opened={draft !== null}
      onClose={onClose}
      withCloseButton={!busy}
      closeOnClickOutside={!busy}
      closeOnEscape={!busy}
      title={text(draft?.isNew ? 'ui.triggers.modal.add' : 'ui.triggers.modal.edit')}
      size="lg"
    >
      {draft !== null && (
        <Stack gap="sm">
          <TriggerForm {...props} draft={draft} />
          <Group justify="flex-end" mt="xs">
            <Button variant="default" disabled={busy} onClick={onClose}>
              {text('ui.triggers.modal.cancel')}
            </Button>
            <Button loading={busy} onClick={onSave}>
              {text('ui.settings.save')}
            </Button>
          </Group>
        </Stack>
      )}
    </Modal>
  );
};
