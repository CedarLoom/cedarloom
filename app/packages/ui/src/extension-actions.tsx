import type { JsonValue, SettingField } from '@cedarloom/core';
import { Button, Code, Group, Modal, Paper, Stack, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useRef, useState } from 'react';
import { SentAnswer, useSent } from './action.tsx';
import type { Api } from './api.ts';
import { ConfirmBox } from './confirm-box.tsx';
import { extensionField } from './extension-field.ts';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { type FieldDraft, SettingControl } from './setting-control.tsx';
import { currentDraftValue, initialDraft } from './settings-form.tsx';
import { Section } from './section.tsx';

type Action = components['schemas']['ExtensionList'][number]['actions'][number];
type Key = string | number;

// A JSON argument as a shell takes it, in single quotes.
const quoted = (value: Key | JsonValue): string => `'${JSON.stringify(value).replaceAll("'", `'\\''`)}'`;

// The command line the action runs, as its confirmation shows it.
const commandLine = (id: string, action: string, row: Key | undefined, input: JsonValue | undefined): string =>
  [
    'cedarloom ext run',
    id,
    action,
    ...(row === undefined ? [] : ['--row', quoted(row)]),
    ...(input === undefined ? [] : ['--input', quoted(input)]),
    '--json',
  ].join(' ');

// The value an action with an input asks for, from the control its schema picks; undefined while it holds none.
const useInput = (
  action: Action,
): {
  field: SettingField | null;
  draft: FieldDraft | null;
  edit: (next: FieldDraft) => void;
  value: JsonValue | undefined;
} => {
  const [field] = useState(() =>
    action.input === undefined
      ? null
      : extensionField({ name: action.name, description: action.description, schema: action.input, value: undefined }),
  );
  const [draft, edit] = useState<FieldDraft | null>(() => field && initialDraft(field));
  return { field, draft, edit, value: field && draft ? currentDraftValue(field, draft) : undefined };
};

type Named = { id: string; action: string; row: string };

// An action's confirmation: it names the action, its extension and the row a row action acts on, asks for the value the
// action declares and shows the command line; Run stays off while the value is missing.
const ActionAsk = ({
  action,
  row,
  named,
  sending,
  onRun,
  onCancel,
}: {
  action: Action;
  row: Key | undefined;
  named: Named;
  sending: boolean;
  onRun: (input: JsonValue | undefined) => void;
  onCancel: () => void;
}): ReactNode => {
  const input = useInput(action);
  return (
    <ConfirmBox
      label={text(row === undefined ? 'ui.extension.ask.label' : 'ui.extension.ask.row-label', named)}
      prompt={text(row === undefined ? 'ui.extension.ask' : 'ui.extension.ask.row', named)}
      sending={sending}
      disabled={input.field !== null && input.value === undefined}
      confirmLabel={text('ui.extension.run')}
      onConfirm={() => onRun(input.value)}
      onCancel={onCancel}
    >
      {input.field && input.draft ? (
        <SettingControl
          field={input.field}
          draft={input.draft}
          knownModels={{}}
          disabled={sending}
          onChange={input.edit}
        />
      ) : (
        row !== undefined && <Text size="sm">{action.description}</Text>
      )}
      <Code fz="xs">{commandLine(named.id, action.name, row, input.value)}</Code>
    </ConfirmBox>
  );
};

// Sends a confirmed action with its row key and input; after an answer it closes the confirmation and has the views of
// `refresh` read their data again, and after a refusal it keeps the confirmation open with the value typed in it.
const useRun = ({
  client,
  id,
  refresh,
  action,
  row,
  done,
}: {
  client: Api;
  id: string;
  refresh: readonly unknown[];
  action: string;
  row: Key | undefined;
  done: () => void;
}) => {
  const { sent, send } = useSent();
  const queries = useQueryClient();
  const run = async (input: JsonValue | undefined): Promise<void> => {
    const params = { path: { id, action } };
    const body = {
      confirm: true as const,
      ...(row === undefined ? {} : { row }),
      ...(input === undefined ? {} : { input }),
    };
    const answered = await send(
      () => client.POST('/api/extensions/{id}/actions/{action}', { params, body }),
      ({ output }) => output,
    );
    if (!answered) return;
    done();
    await queries.invalidateQueries({ queryKey: refresh });
  };
  return { sent, run };
};

/** The reads an action's answer refreshes: `['extensions', id, view]` for one view, `[]` for every read on screen. */
type ActionProps = { client: Api; id: string; refresh: readonly unknown[]; action: Action; row?: Key };

// An action's button, which asks first, and only the confirmation's Run sends the request; the views of `refresh` read their
// data again after an answer. A row action's button names its row.
export const ExtensionAction = ({ client, id, refresh, action, row }: ActionProps) => {
  const [asking, setAsking] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const named = { id, action: action.name, row: String(row) };
  const { sent, run } = useRun({ client, id, refresh, action: action.name, row, done: () => setAsking(false) });
  return (
    <Stack gap="xs" align="flex-start">
      <Group gap="sm" wrap="nowrap">
        <Button
          ref={trigger}
          variant="default"
          size="xs"
          aria-label={row === undefined ? undefined : text('ui.extension.row-action', named)}
          onClick={() => setAsking(true)}
        >
          {action.name}
        </Button>
        {row === undefined && (
          <Text size="sm" c="dimmed">
            {action.description}
          </Text>
        )}
      </Group>
      {asking && (
        <ActionAsk
          action={action}
          row={row}
          named={named}
          sending={sent === 'sending'}
          onRun={(input) => void run(input)}
          onCancel={() => {
            setAsking(false);
            trigger.current?.focus();
          }}
        />
      )}
      <SentAnswer sent={sent} focus />
    </Stack>
  );
};

/** The actions an extension declares for a view or a slot, other than its row actions, each run only after the owner confirms it. */
export const ExtensionActions = ({
  client,
  id,
  refresh,
  actions,
}: {
  client: Api;
  id: string;
  refresh: readonly unknown[];
  actions: readonly Action[];
}): ReactNode =>
  actions.length > 0 && (
    <Section title={text('ui.extension.actions')}>
      <Paper withBorder radius="md" p="md">
        <Stack gap="md">
          {actions.map((action) => (
            <ExtensionAction key={action.name} client={client} id={id} refresh={refresh} action={action} />
          ))}
        </Stack>
      </Paper>
    </Section>
  );

/**
 * The row actions of a table view on one of its rows, each keyed by the row's cell in the column the action names; none
 * where that cell holds no text or number.
 */
export const ExtensionRowActions = ({
  client,
  id,
  refresh,
  actions,
  columns,
  row,
}: {
  client: Api;
  id: string;
  refresh: readonly unknown[];
  actions: readonly Action[];
  columns: readonly string[];
  row: readonly unknown[];
}): ReactNode => (
  <Group gap="xs" align="flex-start">
    {actions.map((action) => {
      const key = row[columns.indexOf(action.row ?? '')];
      return (
        (typeof key === 'string' || typeof key === 'number') && (
          <ExtensionAction
            key={`${action.name}:${JSON.stringify(key)}`}
            client={client}
            id={id}
            refresh={refresh}
            action={action}
            row={key}
          />
        )
      );
    })}
  </Group>
);

// A dialog's confirmation and then the answer, each time it opens with fresh state; a refusal keeps the value typed in it.
const DialogBody = ({
  client,
  id,
  refresh,
  action,
  close,
  onBusy,
}: Omit<ActionProps, 'row'> & { close: () => void; onBusy: (busy: boolean) => void }) => {
  const named = { id, action: action.name, row: '' };
  const { sent, run } = useRun({ client, id, refresh, action: action.name, row: undefined, done: () => undefined });
  const answered = sent !== null && sent !== 'sending' && 'shown' in sent;
  return (
    <Stack gap="md">
      <Text size="sm">{action.description}</Text>
      {!answered && (
        <ActionAsk
          action={action}
          row={undefined}
          named={named}
          sending={sent === 'sending'}
          onRun={(input) => {
            onBusy(true);
            void run(input).finally(() => onBusy(false));
          }}
          onCancel={close}
        />
      )}
      <SentAnswer sent={sent} focus />
    </Stack>
  );
};

/**
 * An action as a toolbar or card button, labelled with its name or `label`, whose confirmation, input and answer open in a
 * dialog, so the toolbar or card keeps its height; it runs only after the owner confirms it.
 */
export const ExtensionDialogAction = ({
  client,
  id,
  refresh,
  action,
  label,
}: Omit<ActionProps, 'row'> & { label?: string }): ReactNode => {
  const [open, setOpen] = useState(false);
  // While the action runs the dialog stays open, so its answer shows and it cannot be sent again before that.
  const [busy, setBusy] = useState(false);
  const close = (): void => {
    if (!busy) setOpen(false);
  };
  return (
    <>
      <Button variant="default" size="xs" title={action.description} onClick={() => setOpen(true)}>
        {label ?? action.name}
      </Button>
      <Modal
        opened={open}
        onClose={close}
        title={text('ui.extension.dialog', { id, action: action.name })}
        closeButtonProps={{ 'aria-label': text('ui.extension.close') }}
      >
        {open && (
          <DialogBody client={client} id={id} refresh={refresh} action={action} close={close} onBusy={setBusy} />
        )}
      </Modal>
    </>
  );
};
