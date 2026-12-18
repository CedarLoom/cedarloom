import type { ConfigScope } from '@cedarloom/core';
import { Button, Group, Modal, NativeSelect, Stack, Switch, Text, Textarea, TextInput } from '@mantine/core';
import type { ReactNode } from 'react';
import { Failed } from './load.tsx';
import { text } from './message.ts';
import { TRIGGER_KINDS, type TriggerDraft, type TriggerKind } from './trigger-draft.ts';

interface ModalProps {
  draft: TriggerDraft | null;
  hasClone: boolean;
  busy: boolean;
  error: string | null;
  onChange: (next: TriggerDraft) => void;
  onScope: (next: ConfigScope) => void;
  onClose: () => void;
  onSave: () => void;
}

interface FieldProps {
  draft: TriggerDraft;
  busy: boolean;
  patch: (update: Partial<TriggerDraft>) => void;
}

const isScope = (value: string): value is ConfigScope => value === 'user' || value === 'local' || value === 'project';
const isKind = (value: string): value is TriggerKind => TRIGGER_KINDS.some((k) => k === value);

const IdentityFields = ({
  draft,
  hasClone,
  busy,
  patch,
  onScope,
}: FieldProps & { hasClone: boolean; onScope: (next: ConfigScope) => void }): ReactNode => {
  const scopes = draft.isNew
    ? ['user', ...(hasClone ? ['local'] : [])]
    : ['user', ...(hasClone ? ['local', 'project'] : [])];
  const isProject = draft.scope === 'project';
  return (
    <>
      <Group grow align="flex-end">
        <TextInput
          label={text('ui.triggers.field.name')}
          placeholder="nightly-review"
          value={draft.name}
          disabled={!draft.isNew || busy}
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

const EventTargetFields = ({ draft, busy, patch }: FieldProps): ReactNode => (
  <>
    <NativeSelect
      label={text('ui.triggers.field.event')}
      data={[...TRIGGER_KINDS]}
      value={draft.trigger}
      disabled={busy}
      onChange={(e) => {
        const next = e.currentTarget.value;
        if (isKind(next)) patch({ trigger: next });
      }}
    />
    <Group grow>
      <TextInput
        label={text('ui.triggers.field.template')}
        value={draft.template}
        disabled={busy}
        onChange={(e) => patch({ template: e.currentTarget.value })}
        required
      />
      <TextInput
        label={text('ui.triggers.field.step')}
        value={draft.step}
        disabled={busy}
        onChange={(e) => patch({ step: e.currentTarget.value })}
      />
    </Group>
  </>
);

const ActiveHoursField = ({ draft, busy, patch }: FieldProps): ReactNode => (
  <TextInput
    label={text('ui.triggers.field.active-hours')}
    placeholder="08:00-20:00"
    value={draft.activeHours}
    disabled={busy}
    onChange={(e) => patch({ activeHours: e.currentTarget.value })}
  />
);

const ScheduleFilterFields = ({ draft, busy, patch }: FieldProps): ReactNode => (
  <>
    <Group grow>
      <TextInput
        label={text('ui.triggers.field.at')}
        placeholder="Mon 04:00"
        value={draft.at}
        disabled={busy}
        onChange={(e) => patch({ at: e.currentTarget.value })}
      />
      <ActiveHoursField draft={draft} busy={busy} patch={patch} />
    </Group>
    <Group grow align="flex-start">
      <Textarea
        label={text('ui.triggers.field.labels')}
        placeholder={'ready\npriority'}
        minRows={2}
        autosize={false}
        value={draft.labels}
        disabled={busy}
        onChange={(e) => patch({ labels: e.currentTarget.value })}
      />
      <Textarea
        label={text('ui.triggers.field.branches')}
        placeholder="main"
        minRows={2}
        autosize={false}
        value={draft.branches}
        disabled={busy}
        onChange={(e) => patch({ branches: e.currentTarget.value })}
      />
    </Group>
  </>
);

const WindowFields = ({ draft, busy, patch }: FieldProps): ReactNode => (
  <Group grow>
    <TextInput
      label={text('ui.triggers.field.runs')}
      placeholder="1"
      value={draft.runs}
      disabled={busy}
      onChange={(e) => patch({ runs: e.currentTarget.value })}
    />
    <TextInput
      label={text('ui.triggers.field.minutes')}
      placeholder="60"
      value={draft.minutes}
      disabled={busy}
      onChange={(e) => patch({ minutes: e.currentTarget.value })}
    />
  </Group>
);

// A default trigger takes only its active hours beside its switch; any other trigger its whole definition, or in project scope
// the fields that narrow it.
const DefinitionFields = ({ draft, busy, patch }: FieldProps): ReactNode =>
  draft.builtin ? (
    <ActiveHoursField draft={draft} busy={busy} patch={patch} />
  ) : (
    <>
      {draft.scope !== 'project' && <EventTargetFields draft={draft} busy={busy} patch={patch} />}
      <ScheduleFilterFields draft={draft} busy={busy} patch={patch} />
      <WindowFields draft={draft} busy={busy} patch={patch} />
    </>
  );

/** Modal editor for creating a flow trigger or writing a scope override via `PUT /api/triggers/:name`. */
export const TriggerModal = ({
  draft,
  hasClone,
  busy,
  error,
  onChange,
  onScope,
  onClose,
  onSave,
}: ModalProps): ReactNode => {
  const patch = (update: Partial<TriggerDraft>) => {
    if (draft !== null) onChange({ ...draft, ...update });
  };
  return (
    <Modal
      opened={draft !== null}
      onClose={onClose}
      withCloseButton={!busy}
      closeOnClickOutside={!busy}
      closeOnEscape={!busy}
      title={text(draft?.isNew ? 'ui.triggers.modal.add' : 'ui.triggers.modal.edit')}
      size="md"
    >
      {draft !== null && (
        <Stack gap="sm">
          {draft.scope === 'project' && (
            <Text size="xs" c="dimmed">
              {text('ui.triggers.modal.project-hint')}
            </Text>
          )}
          <IdentityFields draft={draft} hasClone={hasClone} busy={busy} patch={patch} onScope={onScope} />
          <DefinitionFields draft={draft} busy={busy} patch={patch} />
          {error !== null && <Failed message={error} focus />}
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
