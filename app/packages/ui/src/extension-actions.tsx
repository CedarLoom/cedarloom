import type { JsonValue, SettingField } from '@cedarloom/core';
import { Button, Code, Group, Modal, Paper, Stack, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { SentAnswer, useSent } from './action.tsx';
import type { Api } from './api.ts';
import { ConfirmBox } from './confirm-box.tsx';
import { extensionField } from './extension-field.ts';
import { RunLines, RunReply, useExtensionRun } from './extension-run.tsx';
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

// The value an action with an input asks for, from the control its schema picks, `initial` at first; undefined while it holds
// none.
const useInput = (
  action: Action,
  initial?: JsonValue,
): {
  field: SettingField | null;
  draft: FieldDraft | null;
  edit: (next: FieldDraft) => void;
  value: JsonValue | undefined;
} => {
  const [field] = useState(() =>
    action.input === undefined
      ? null
      : extensionField({ name: action.name, description: action.description, schema: action.input, value: initial }),
  );
  const [draft, edit] = useState<FieldDraft | null>(() => field && initialDraft(field));
  return { field, draft, edit, value: field && draft ? currentDraftValue(field, draft) : undefined };
};

type Named = { id: string; action: string; row: string };

// The label and question of an action's confirmation, which name its row for a row action.
const askText = (row: Key | undefined, named: Named): { label: string; prompt: string } =>
  row === undefined
    ? { label: text('ui.extension.ask.label', named), prompt: text('ui.extension.ask', named) }
    : { label: text('ui.extension.ask.row-label', named), prompt: text('ui.extension.ask.row', named) };

// The value an action's confirmation asks for, or the description of a row action that asks for none, and the command line.
const ActionInput = ({
  action,
  row,
  named,
  input,
  disabled,
}: {
  action: Action;
  row: Key | undefined;
  named: Named;
  input: ReturnType<typeof useInput>;
  disabled: boolean;
}): ReactNode => (
  <>
    {input.field && input.draft ? (
      <SettingControl
        field={input.field}
        draft={input.draft}
        knownModels={{}}
        disabled={disabled}
        onChange={input.edit}
      />
    ) : (
      row !== undefined && <Text size="sm">{action.description}</Text>
    )}
    <Code fz="xs">{commandLine(named.id, action.name, row, input.value)}</Code>
  </>
);

// An action's confirmation: it names the action, its extension and the row a row action acts on, asks for the value the
// action declares and shows the command line; Run stays off while the value is missing.
const ActionAsk = ({
  action,
  row,
  named,
  initial,
  sending,
  onRun,
  onCancel,
}: {
  action: Action;
  row: Key | undefined;
  named: Named;
  initial?: JsonValue | undefined;
  sending: boolean;
  onRun: (input: JsonValue | undefined) => void;
  onCancel: () => void;
}): ReactNode => {
  const input = useInput(action, initial);
  return (
    <ConfirmBox
      {...askText(row, named)}
      sending={sending}
      danger={action.role === 'remove'}
      disabled={input.field !== null && input.value === undefined}
      confirmLabel={text('ui.extension.run')}
      onConfirm={() => onRun(input.value)}
      onCancel={onCancel}
    >
      <ActionInput action={action} row={row} named={named} input={input} disabled={sending} />
    </ConfirmBox>
  );
};

/** The reads an action's answer refreshes: `['extensions', id, view]` for one view, `[]` for every read on screen. */
type ActionProps = { client: Api; id: string; refresh: readonly unknown[]; action: Action; row?: Key };

// A long-running action's confirmation: Run starts it, and the confirmation stays to list its lines, ask for its reply where
// it asks, and offer Stop in place of Run while it runs, with Cancel off; its output or refusal shows when it ends.
const LongActionAsk = ({
  client,
  id,
  refresh,
  action,
  row,
  named,
  onCancel,
  onBusy,
}: Omit<ActionProps, 'row'> & {
  row?: Key | undefined;
  named: Named;
  onCancel: () => void;
  onBusy?: (busy: boolean) => void;
}): ReactNode => {
  const input = useInput(action);
  const run = useExtensionRun({ client, id, action: action.name, row, refresh });
  const lines = useRef<HTMLDivElement>(null);
  // The dialog stays open from Run on: a run started and then left could not be stopped.
  const busy = run.sending || run.running;
  useEffect(() => onBusy?.(busy), [busy, onBusy]);
  return (
    <>
      <ConfirmBox
        {...askText(row, named)}
        sending={run.sending}
        locked={run.running}
        disabled={!run.running && input.field !== null && input.value === undefined}
        confirmLabel={text(run.running ? 'ui.extension.stop' : 'ui.extension.run')}
        onConfirm={() => void (run.running ? run.stop() : run.start(input.value))}
        onCancel={onCancel}
      >
        <ActionInput action={action} row={row} named={named} input={input} disabled={run.sending || run.running} />
        <RunLines action={action.name} lines={run.lines} ref={lines} />
        {action.reply !== undefined && (
          <RunReply
            action={action.name}
            lines={run.lines}
            asking={run.asking}
            schema={action.reply}
            sending={run.sending}
            onSend={(value, ask) => void run.reply(value, ask).then((taken) => taken && lines.current?.focus())}
          />
        )}
      </ConfirmBox>
      {/* Below the confirmation, so the outcome showing moves none of its buttons. */}
      <SentAnswer {...run.outcome} />
    </>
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

// An action's button, which asks first, and only the confirmation's Run sends the request; the views of `refresh` read their
// data again after an answer. A row action's button names its row.
const ExtensionAction = ({ client, id, refresh, action, row }: ActionProps) => {
  const [asking, setAsking] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const named = { id, action: action.name, row: String(row) };
  const { sent, run } = useRun({ client, id, refresh, action: action.name, row, done: () => setAsking(false) });
  const cancel = (): void => {
    setAsking(false);
    trigger.current?.focus();
  };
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
      {asking &&
        (action.timeout === undefined ? (
          <ActionAsk
            action={action}
            row={row}
            named={named}
            sending={sent === 'sending'}
            onRun={(input) => void run(input)}
            onCancel={cancel}
          />
        ) : (
          <LongActionAsk {...{ client, id, refresh, action, row }} named={named} onCancel={cancel} />
        ))}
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

/** A dialog's action, on `row` for a row action, its input starting at `initial`. */
type DialogProps = ActionProps & { initial?: JsonValue | undefined };

// A dialog's confirmation and then the answer, each time it opens with fresh state; a refusal keeps the value typed in it.
const DialogBody = ({
  client,
  id,
  refresh,
  action,
  row,
  initial,
  close,
  onBusy,
}: DialogProps & { close: () => void; onBusy: (busy: boolean) => void }) => {
  const named = { id, action: action.name, row: row === undefined ? '' : String(row) };
  const { sent, run } = useRun({ client, id, refresh, action: action.name, row, done: () => undefined });
  const answered = sent !== null && sent !== 'sending' && 'shown' in sent;
  if (action.timeout !== undefined)
    return (
      <Stack gap="md">
        {row === undefined && <Text size="sm">{action.description}</Text>}
        <LongActionAsk
          client={client}
          id={id}
          refresh={refresh}
          action={action}
          row={row}
          named={named}
          onCancel={close}
          onBusy={onBusy}
        />
      </Stack>
    );
  return (
    <Stack gap="md">
      {row === undefined && <Text size="sm">{action.description}</Text>}
      {!answered && (
        <ActionAsk
          action={action}
          row={row}
          named={named}
          initial={initial}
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
 * An action's confirmation, input and answer in a dialog while `opened`, so the page around it keeps its height; it runs only
 * after the owner confirms it, and the dialog stays open while it runs.
 */
export const ActionDialog = ({
  opened,
  onClose,
  ...props
}: DialogProps & { opened: boolean; onClose: () => void }): ReactNode => {
  // While the action runs the dialog stays open, so its answer shows and it cannot be sent again before that.
  const [busy, setBusy] = useState(false);
  const close = (): void => {
    if (!busy) onClose();
  };
  return (
    <Modal
      opened={opened}
      onClose={close}
      title={text('ui.extension.dialog', { id: props.id, action: props.action.name })}
      closeButtonProps={{ 'aria-label': text('ui.extension.close') }}
    >
      {opened && <DialogBody {...props} close={close} onBusy={setBusy} />}
    </Modal>
  );
};

/** An action as a toolbar or card button, labeled with its name or `label`, whose confirmation opens in a dialog. */
export const ExtensionDialogAction = ({
  client,
  id,
  refresh,
  action,
  label,
}: Omit<ActionProps, 'row'> & { label?: string }): ReactNode => {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="default" size="xs" title={action.description} onClick={() => setOpen(true)}>
        {label ?? action.name}
      </Button>
      <ActionDialog
        client={client}
        id={id}
        refresh={refresh}
        action={action}
        opened={open}
        onClose={() => setOpen(false)}
      />
    </>
  );
};
