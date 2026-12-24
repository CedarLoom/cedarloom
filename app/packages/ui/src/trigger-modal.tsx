import { ConfigScope } from '@cedarloom/core';
import { Button, Group, Modal, NativeSelect, Select, Stack, Switch, Text, TextInput } from '@mantine/core';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { cloneQuery } from './config-clone.ts';
import { dataOf, Failed, failureOf, useAnswer } from './load.tsx';
import { text } from './message.ts';
import {
  type DraftField,
  isRunDefault,
  takesModels,
  type TriggerDraft,
  type TriggerEvent,
  type TriggerRow,
  withEvent,
} from './trigger-draft.ts';
import {
  ActiveHoursField,
  CountField,
  type FieldProps,
  FilterFields,
  LimitsFields,
  ModelsField,
  PrecheckField,
  ScheduleFields,
  TimezoneField,
} from './trigger-fields.tsx';
import { TriggerPreviewPanel } from './trigger-preview.tsx';

/** A check of the draft that failed, on the field it belongs to. */
export type FieldError = { field: DraftField; message: string };

interface ModalProps {
  client: Api;
  clone: string | undefined;
  draft: TriggerDraft | null;
  // The trigger a project override narrows: its time and filter lists are what the override may narrow from.
  base: TriggerRow | null;
  hasClone: boolean;
  busy: boolean;
  error: FieldError | null;
  onChange: (next: TriggerDraft) => void;
  onScope: (next: ConfigScope) => void;
  onClose: () => void;
  onSave: () => void;
}

const isScope = (value: string): value is ConfigScope => (ConfigScope.options as readonly string[]).includes(value);
const errorOn = (error: FieldError | null, field: DraftField): string | undefined =>
  error?.field === field ? error.message : undefined;

// The switch; a default trigger's scope may also leave it to the layers before it, and a project one only switches off.
const StateField = ({ draft, busy, patch }: FieldProps): ReactNode => {
  const isProject = draft.scope === 'project';
  const off = draft.enabled === false;
  if (!draft.builtin || isProject) {
    return (
      <Switch
        label={text(isProject ? 'ui.triggers.field.project-disable' : 'ui.triggers.field.enabled')}
        checked={off === isProject}
        disabled={busy}
        onChange={(e) => patch({ enabled: e.currentTarget.checked !== isProject })}
      />
    );
  }
  const set = off ? 'off' : 'on';
  return (
    <NativeSelect
      label={text('ui.triggers.field.state')}
      data={[
        { value: '', label: text('ui.triggers.inherit') },
        ...(['on', 'off'] as const).map((state) => ({ value: state, label: text('ui.triggers.state', { state }) })),
      ]}
      value={draft.enabled === null ? '' : set}
      disabled={busy}
      onChange={(e) => patch({ enabled: e.currentTarget.value === '' ? null : e.currentTarget.value === 'on' })}
    />
  );
};

const IdentityFields = ({
  draft,
  hasClone,
  busy,
  patch,
  onScope,
  error,
}: FieldProps & { hasClone: boolean; onScope: (next: ConfigScope) => void; error: string | undefined }): ReactNode => {
  const scopes = draft.isNew
    ? ['user', ...(hasClone ? ['owner', 'local'] : [])]
    : ['user', ...(hasClone ? ['owner', 'local', 'project'] : [])];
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
      <StateField draft={draft} busy={busy} patch={patch} />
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

/** The flow picker, by name with the id beneath; a default trigger's scope may leave it to the layers before it. */
const FlowField = ({
  draft,
  busy,
  patch,
  flows,
  error,
}: FieldProps & { flows: readonly Flow[]; error: string | undefined }): ReactNode => {
  const named = flows.filter((f) => f.name !== undefined);
  const known = named.some((f) => f.id === draft.flow) || draft.flow === '';
  const data = [
    ...named.map((f) => ({ value: f.id, label: f.name ?? f.id })),
    ...(known ? [] : [{ value: draft.flow, label: draft.flow }]),
  ];
  return (
    <Select
      label={text('ui.triggers.field.flow')}
      data={data}
      value={draft.flow === '' ? null : draft.flow}
      // The blank line holds the id's place, so a pick moves nothing below.
      description={draft.flow === '' ? '\u00a0' : draft.flow}
      searchable
      {...(draft.builtin ? { placeholder: text('ui.triggers.inherit'), clearable: true } : { required: true })}
      allowDeselect={false}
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
      onChange={(v) => patch({ flow: v ?? '', step: '' })}
    />
  );
};

/** The flow picker, and the step to start at, from the flow's own steps. */
const FlowFields = ({
  steps,
  ...props
}: FieldProps & { flows: readonly Flow[]; steps: readonly string[]; error: string | undefined }): ReactNode => {
  const { draft, busy, patch } = props;
  return (
    <Group grow align="flex-start">
      <FlowField {...props} />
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

const overrideTimeText = ({ at, scope }: TriggerDraft, base: TriggerRow | null): string => {
  if (scope === 'project') return text(at === '' ? 'ui.triggers.narrow-time' : 'ui.triggers.keep-time');
  return at === '' ? text('ui.triggers.set-time', { at: base?.at ?? '' }) : text('ui.triggers.inherit-time');
};

/** An override's time: the trigger's own until the form sets another, and back; a project one only narrows it. */
const OverrideSchedule = ({ draft, busy, patch, base }: FieldProps & { base: TriggerRow | null }): ReactNode => (
  <>
    {draft.at !== '' && <ScheduleFields draft={draft} busy={busy} patch={patch} />}
    <Group>
      <Button
        variant="subtle"
        size="compact-sm"
        disabled={busy}
        onClick={() => patch({ at: draft.at === '' ? (base?.at ?? '') : '' })}
      >
        {overrideTimeText(draft, base)}
      </Button>
    </Group>
  </>
);

type Data = { client: Api; clone: string | undefined };

/** The event catalog of the clone, which the Triggers page asks for before the form opens. */
export const useEvents = ({ client, clone }: Data) =>
  useAnswer(['triggers', 'events', clone ?? null], () =>
    client.GET('/api/triggers/events', { params: { query: cloneQuery(clone) } }),
  ).answered;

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
  const steps = useSteps(data, draft.flow);
  const clock = events.find((e) => e.name === draft.trigger)?.capability === 'clock';
  return (
    <>
      <EventField draft={draft} busy={busy} events={events} onEvent={(e) => onChange(withEvent(draft, e))} />
      <FlowFields {...fields} flows={flows} steps={steps} error={errorOn(error, 'flow')} />
      {clock && <ScheduleFields {...fields} />}
      {clock && <TimezoneField {...fields} />}
      {draft.trigger === 'merges' && <CountField {...fields} error={errorOn(error, 'count')} />}
      <ModelsField {...fields} />
      {draft.scope === 'user' && <PrecheckField {...fields} />}
    </>
  );
};

// The names a filter field picks from: a project override only drops names from a list its trigger has; label fields pick
// from the repository's labels, a field with a closed set from that set; other fields take free names.
const optionsFor =
  (base: TriggerRow | null, labels: readonly string[] | null) =>
  ({ key, values, options }: TriggerEvent['filter'][number]): readonly string[] | null =>
    Object.entries(base?.filter ?? {}).find(([k]) => k === key)?.[1] ??
    (values === 'labels' ? labels : (options ?? null));

// The catalog's events, the one the draft names and whether the clock fires it, and the repository's labels.
const chosen = (catalog: { events: TriggerEvent[]; labels: string[] | null } | null, trigger: string) => {
  const events = catalog?.events ?? [];
  const event = events.find((e) => e.name === trigger);
  return { events, event, clock: event?.capability === 'clock', labels: catalog?.labels ?? null };
};

/** The project hint, the name, scope and switch, and a catalog that could not be read. */
const FormHead = ({
  fields,
  hasClone,
  onScope,
  error,
  failed,
}: ModalProps & { fields: FieldProps; failed: string | null }): ReactNode => (
  <>
    {(fields.draft.scope === 'project' || fields.draft.builtin) && (
      <Text size="xs" c="dimmed">
        {text(fields.draft.scope === 'project' ? 'ui.triggers.modal.project-hint' : 'ui.triggers.modal.inherit-hint')}
      </Text>
    )}
    <IdentityFields {...fields} hasClone={hasClone} onScope={onScope} error={errorOn(error, 'name')} />
    {failed !== null && <Failed message={failed} focus={false} />}
  </>
);

/** The form's fields: who and where, then for a definition the event and flow, then what the event declares, then limits, then
 * what the draft would match. */
const DefinitionForm = (props: ModalProps & { draft: TriggerDraft }): ReactNode => {
  const { draft, busy, error, onChange } = props;
  const fields = { draft, busy, patch: (update: Partial<TriggerDraft>) => onChange({ ...draft, ...update }) };
  const answered = useEvents(props);
  const { events, event, clock, labels } = chosen(dataOf(answered), draft.trigger);
  const isProject = draft.scope === 'project';
  const optionsOf = optionsFor(isProject ? props.base : null, labels);
  return (
    <Stack gap="sm">
      <FormHead {...props} fields={fields} failed={failureOf(answered)} />
      {isProject ? (
        <>
          {clock && <OverrideSchedule {...fields} base={props.base} />}
          {draft.trigger === 'merges' && <CountField {...fields} error={errorOn(error, 'count')} />}
        </>
      ) : (
        <DefinitionFields data={props} fields={fields} events={events} error={error} onChange={onChange} />
      )}
      {event !== undefined && <FilterFields {...fields} event={event} optionsOf={optionsOf} />}
      <LimitsFields
        key={draft.scope}
        {...fields}
        error={errorOn(error, 'limits')}
        withTimezone={!clock && !isProject}
      />
      <TriggerPreviewPanel client={props.client} clone={props.clone} draft={draft} />
      {error?.field === 'form' && <Failed message={error.message} focus />}
    </Stack>
  );
};

/** A default trigger's form: its switch and flow, then a label or fix trigger's active hours, or a run trigger's time or count, limits,
 * models and precheck, all a layer may set on it. */
const BuiltinForm = (props: ModalProps & { draft: TriggerDraft }): ReactNode => {
  const { draft, busy, error, onChange } = props;
  const fields = { draft, busy, patch: (update: Partial<TriggerDraft>) => onChange({ ...draft, ...update }) };
  const flows = useFlows(props);
  return (
    <Stack gap="sm">
      <FormHead {...props} fields={fields} failed={null} />
      {draft.scope !== 'project' && <FlowField {...fields} flows={flows} error={errorOn(error, 'flow')} />}
      {isRunDefault(draft) ? <RunDefaultFields {...props} fields={fields} /> : <ActiveHoursField {...fields} />}
      {error?.field === 'form' && <Failed message={error.message} focus />}
    </Stack>
  );
};

// A run trigger's own fields: its time (with its zone) or count, limits and models, as the layer may set them.
const RunDefaultFields = (props: ModalProps & { draft: TriggerDraft; fields: FieldProps }): ReactNode => {
  const { draft, error, fields } = props;
  const isProject = draft.scope === 'project';
  const clock = draft.trigger === 'schedule';
  return (
    <>
      {clock && <OverrideSchedule {...fields} base={props.base} />}
      {clock && !isProject && <TimezoneField {...fields} />}
      {!clock && <CountField {...fields} error={errorOn(error, 'count')} />}
      <LimitsFields
        key={draft.scope}
        {...fields}
        error={errorOn(error, 'limits')}
        withTimezone={!clock && !isProject}
      />
      {!isProject && takesModels(draft) && <ModelsField {...fields} />}
      {draft.scope === 'user' && <PrecheckField {...fields} />}
    </>
  );
};

const TriggerForm = (props: ModalProps & { draft: TriggerDraft }): ReactNode =>
  props.draft.builtin ? <BuiltinForm {...props} /> : <DefinitionForm {...props} />;

/** Modal editor for creating a flow trigger or writing a scope override via `PUT /api/triggers/:name`. */
export const TriggerModal = (props: ModalProps): ReactNode => {
  const { draft, busy, onClose, onSave } = props;
  return (
    <Modal
      opened={draft !== null}
      onClose={onClose}
      withCloseButton={!busy}
      closeButtonProps={{ 'aria-label': text('ui.proposals.close-dialog') }}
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
