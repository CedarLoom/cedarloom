import { ConfigScope } from '@cedarloom/core';
import {
  Button,
  Group,
  Input,
  Modal,
  NativeSelect,
  SegmentedControl,
  Select,
  Stack,
  Switch,
  Text,
  Textarea,
  TextInput,
} from '@mantine/core';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { Choice } from './choice.tsx';
import { cloneQuery } from './config-clone.ts';
import { ConfirmBox } from './confirm-box.tsx';
import { dataOf, Failed, failureOf, useAnswer } from './load.tsx';
import { text } from './message.ts';
import {
  type DraftField,
  isRunDefault,
  runsByHand,
  takesModels,
  type TriggerDraft,
  type TriggerEvent,
  type TriggerRow,
  withEvent,
  withRun,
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
import { isStepFlow, type Run, RUNS } from './trigger-step.ts';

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
  // Saves the trigger, then runs it once.
  onTry: () => void;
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

type Flow = { id: string; name: string };
type Flows = { flows: readonly Flow[]; chains: readonly Flow[] };

const optionsOf = (list: readonly Flow[]) => list.map((f) => ({ value: f.id, label: f.name }));

/** The flow picker, by name with the id beneath, flows then chains; a default trigger's scope may leave it to the layers before it. */
const FlowField = ({
  draft,
  busy,
  patch,
  flows,
  chains,
  error,
}: FieldProps & Flows & { error: string | undefined }): ReactNode => {
  const known = [...flows, ...chains].some((f) => f.id === draft.flow) || draft.flow === '';
  const data = [
    ...optionsOf(flows),
    ...(known ? [] : [{ value: draft.flow, label: draft.flow }]),
    ...(chains.length === 0 ? [] : [{ group: text('ui.flows.chains-label'), items: optionsOf(chains) }]),
  ];
  const chain = chains.some((f) => f.id === draft.flow);
  return (
    <Select
      label={text('ui.triggers.field.flow')}
      data={data}
      value={draft.flow === '' ? null : draft.flow}
      // The blank line holds the id's place, so a pick moves nothing below.
      description={
        draft.flow === '' ? '\u00a0' : `${draft.flow}${chain ? `. ${text('ui.triggers.field.chain-hint')}` : ''}`
      }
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

type StepFieldProps = FieldProps & { error: string | undefined };

/** The skill the trigger runs, from the skills a flow's step may name. */
const SkillField = ({ data, draft, busy, patch, error }: StepFieldProps & { data: Data }): ReactNode => {
  const { client, clone } = data;
  const { answered } = useAnswer(['flows', 'catalog', clone ?? null], () =>
    client.GET('/api/flows/catalog', { params: { query: cloneQuery(clone) } }),
  );
  const skills = dataOf(answered)?.skills.map((s) => s.name) ?? [];
  return (
    <Select
      label={text('ui.triggers.field.skill')}
      data={[...new Set([...skills, ...(draft.skill === '' ? [] : [draft.skill])])]}
      value={draft.skill === '' ? null : draft.skill}
      searchable
      required
      allowDeselect={false}
      error={error ?? failureOf(answered)}
      disabled={busy}
      onChange={(v) => patch({ skill: v ?? '' })}
    />
  );
};

const WritesField = ({ draft, busy, patch }: FieldProps): ReactNode => (
  <Choice
    name={text('ui.triggers.field.writes')}
    value={draft.writes ? 'yes' : 'no'}
    values={['no', 'yes']}
    label={(writes) => text('ui.triggers.writes', { writes })}
    choose={(v) => patch({ writes: v === 'yes' })}
    disabled={busy}
  />
);

// What a step that may change files works on, which decides where its change goes.
const workOf = (trigger: string): string => {
  if (trigger.startsWith('issue.')) return 'issue';
  if (trigger === 'run.ended') return 'run';
  return trigger.startsWith('pr.') && trigger !== 'pr.merged' && trigger !== 'pr.closed' ? 'pull' : 'other';
};

/** The one skill or instruction, and whether it may change files. */
const StepFields = (props: StepFieldProps & { data: Data }): ReactNode => {
  const { draft, busy, patch, error } = props;
  return (
    <>
      {draft.run === 'skill' ? (
        <Group grow align="flex-start">
          <SkillField {...props} />
          <WritesField {...props} />
        </Group>
      ) : (
        <>
          <Textarea
            label={text('ui.triggers.field.instruction')}
            value={draft.text}
            autosize
            minRows={3}
            maxRows={12}
            required
            error={error}
            disabled={busy}
            onChange={(e) => patch({ text: e.currentTarget.value })}
          />
          <WritesField {...props} />
        </>
      )}
      <Text size="xs" c="dimmed">
        {text('ui.triggers.writes-hint', { target: draft.writes ? workOf(draft.trigger) : 'none' })}
      </Text>
      {!draft.isNew && (
        <Text size="xs" c="dimmed">
          {text('ui.triggers.open-run-hint')}
        </Text>
      )}
    </>
  );
};

/** What the trigger runs: a flow or a chain, or one skill or instruction. */
const RunFields = ({
  data,
  fields,
  error,
  onChange,
}: {
  data: Data;
  fields: FieldProps;
  error: FieldError | null;
  onChange: (next: TriggerDraft) => void;
}): ReactNode => {
  const { draft, busy } = fields;
  const flows = useFlows(data);
  return (
    <>
      <Input.Wrapper label={text('ui.triggers.field.run')} labelElement="div">
        <div>
          <SegmentedControl<Run>
            aria-label={text('ui.triggers.field.run')}
            transitionDuration={0}
            value={draft.run}
            data={RUNS.map((run) => ({ value: run, label: text('ui.triggers.run', { run }) }))}
            disabled={busy}
            onChange={(run) => onChange(withRun(draft, run))}
          />
        </div>
      </Input.Wrapper>
      {draft.run === 'flow' ? (
        <FlowField {...fields} {...flows} error={errorOn(error, 'flow')} />
      ) : (
        <StepFields {...fields} data={data} error={errorOn(error, 'step')} />
      )}
      {draft.step !== '' && <Text size="sm">{text('ui.triggers.starts-at', { step: draft.step })}</Text>}
    </>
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

// The valid flows and chains a trigger runs: none of the project's, and one that a trigger's form wrote is that trigger's alone.
const useFlows = ({ client, clone }: Data): Flows => {
  const list = dataOf(
    useAnswer(['flows', 'list', clone ?? null], () =>
      client.GET('/api/flows', { params: { query: cloneQuery(clone) } }),
    ).answered,
  );
  return {
    flows: (list?.templates ?? []).flatMap((f) =>
      'error' in f || f.layer === 'project' || isStepFlow(f.id) ? [] : [f],
    ),
    chains: (list?.chains ?? []).flatMap((f) => ('error' in f ? [] : [f])),
  };
};

type Chosen = ReturnType<typeof chosen>;

const WHENS = ['schedule', 'event'] as const;

const WhenChoice = ({
  clock,
  disabled,
  onChoose,
}: {
  clock: boolean;
  disabled: boolean;
  onChoose: (when: (typeof WHENS)[number]) => void;
}): ReactNode => (
  <Input.Wrapper label={text('ui.triggers.field.when')} labelElement="div">
    <div>
      <SegmentedControl
        aria-label={text('ui.triggers.field.when')}
        transitionDuration={0}
        value={clock ? 'schedule' : 'event'}
        data={WHENS.map((when) => ({ value: when, label: text('ui.triggers.when', { when }) }))}
        disabled={disabled}
        onChange={onChoose}
      />
    </div>
  </Input.Wrapper>
);

/** When a definition fires: at a time, or on an event with the filter fields it declares. */
const WhenFields = ({
  fields,
  catalog,
  error,
  onChange,
}: {
  fields: FieldProps;
  catalog: Chosen;
  error: FieldError | null;
  onChange: (next: TriggerDraft) => void;
}): ReactNode => {
  const { draft, busy } = fields;
  const { events, event, clock, labels } = catalog;
  const happenings = events.filter((e) => e.capability !== 'clock');
  const pick = (next: TriggerEvent | undefined) => next !== undefined && onChange(withEvent(draft, next));
  return (
    <>
      <WhenChoice
        clock={clock}
        disabled={busy || event === undefined}
        onChoose={(when) =>
          pick(
            (when === 'schedule' ? events : happenings).find(
              (e) => e.supported && (when === 'event' || e.capability === 'clock'),
            ),
          )
        }
      />
      {clock ? (
        <>
          <ScheduleFields {...fields} />
          <TimezoneField {...fields} />
        </>
      ) : (
        <>
          <EventField draft={draft} busy={busy} events={happenings} onEvent={pick} />
          {event !== undefined && ['issues', 'pull-requests'].includes(event.category) && (
            <Text size="xs" c="dimmed">
              {text('ui.triggers.trusted', { category: event.category })}
            </Text>
          )}
        </>
      )}
      {draft.trigger === 'merges' && <CountField {...fields} error={errorOn(error, 'count')} />}
      {event !== undefined && <FilterFields {...fields} event={event} optionsOf={optionsFor(null, labels)} />}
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

// The catalog's events, the one the draft names and whether the clock fires it, also before the catalog is read, and the repository's labels.
const chosen = (catalog: { events: TriggerEvent[]; labels: string[] | null } | null, trigger: string) => {
  const events = catalog?.events ?? [];
  const event = events.find((e) => e.name === trigger);
  return { events, event, clock: trigger === 'schedule', labels: catalog?.labels ?? null };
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

/** A project override's fields: its time or count and its filter lists, which only narrow the trigger's. */
const OverrideFields = ({
  base,
  fields,
  catalog: { event, clock, labels },
  error,
}: {
  base: TriggerRow | null;
  fields: FieldProps;
  catalog: Chosen;
  error: FieldError | null;
}): ReactNode => (
  <>
    {clock && <OverrideSchedule {...fields} base={base} />}
    {fields.draft.trigger === 'merges' && <CountField {...fields} error={errorOn(error, 'count')} />}
    {event !== undefined && <FilterFields {...fields} event={event} optionsOf={optionsFor(base, labels)} />}
  </>
);

/** The form's fields: for a definition when it fires, what it runs, then its name and place; for a project override its name, then what
 * it narrows; then limits, and what the draft would match. */
const DefinitionForm = (props: ModalProps & { draft: TriggerDraft }): ReactNode => {
  const { draft, busy, error, onChange } = props;
  const fields = { draft, busy, patch: (update: Partial<TriggerDraft>) => onChange({ ...draft, ...update }) };
  const answered = useEvents(props);
  const catalog = chosen(dataOf(answered), draft.trigger);
  const { clock } = catalog;
  const isProject = draft.scope === 'project';
  const head = <FormHead {...props} fields={fields} failed={failureOf(answered)} />;
  return (
    <Stack gap="sm">
      {isProject ? (
        <>
          {head}
          <OverrideFields base={props.base} fields={fields} catalog={catalog} error={error} />
        </>
      ) : (
        <>
          <WhenFields fields={fields} catalog={catalog} error={error} onChange={onChange} />
          <RunFields data={props} fields={fields} error={error} onChange={onChange} />
          <ModelsField {...fields} client={props.client} clone={props.clone} />
          {head}
          {draft.scope === 'user' && <PrecheckField {...fields} />}
        </>
      )}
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
      {draft.scope !== 'project' && <FlowField {...fields} {...flows} error={errorOn(error, 'flow')} />}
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
      {!isProject && takesModels(draft) && <ModelsField {...fields} client={props.client} clone={props.clone} />}
      {draft.scope === 'user' && <PrecheckField {...fields} />}
    </>
  );
};

const TriggerForm = (props: ModalProps & { draft: TriggerDraft }): ReactNode =>
  props.draft.builtin ? <BuiltinForm {...props} /> : <DefinitionForm {...props} />;

/** Save and Try it now, which asks first, as it saves the trigger and starts a run; for a trigger the watcher's own reads start, a
 * project override, or without a clone to run in, only Save. */
const FormActions = ({
  draft,
  hasClone,
  busy,
  onClose,
  onSave,
  onTry,
}: Pick<ModalProps, 'hasClone' | 'busy' | 'onClose' | 'onSave' | 'onTry'> & { draft: TriggerDraft }): ReactNode => {
  const [asking, setAsking] = useState(false);
  if (asking) {
    return (
      <ConfirmBox
        label={text('ui.triggers.try-label', { name: draft.name })}
        prompt={text('ui.triggers.try-save-prompt')}
        sending={busy}
        confirmLabel={text('ui.triggers.action.run')}
        onConfirm={() => {
          setAsking(false);
          onTry();
        }}
        onCancel={() => setAsking(false)}
      >
        {null}
      </ConfirmBox>
    );
  }
  return (
    <Group justify="flex-end" mt="xs">
      <Button variant="default" disabled={busy} onClick={onClose}>
        {text('ui.triggers.modal.cancel')}
      </Button>
      {hasClone && draft.scope !== 'project' && runsByHand(draft) && (
        <Button variant="default" disabled={busy || draft.enabled === false} onClick={() => setAsking(true)}>
          {text('ui.triggers.action.run')}
        </Button>
      )}
      <Button loading={busy} onClick={onSave}>
        {text('ui.settings.save')}
      </Button>
    </Group>
  );
};

/** Modal editor for creating a flow trigger or writing a scope override via `PUT /api/triggers/:name`. */
export const TriggerModal = (props: ModalProps): ReactNode => {
  const { draft, busy, onClose } = props;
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
          <FormActions {...props} draft={draft} />
        </Stack>
      )}
    </Modal>
  );
};
