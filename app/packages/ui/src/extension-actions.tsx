import './extension-actions.css';
import type { JsonValue } from '@cedarloom/core';
import { Button, Checkbox, Code, Group, Menu, Notification, Paper, Portal, Stack, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronDown } from 'lucide-react';
import { type ReactNode, type Ref, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { SentAnswer } from './action.tsx';
import type { Api } from './api.ts';
import { QuestionBox, QuestionPane } from './question.tsx';
import { extensionField } from './extension-field.ts';
import { RunLines, RunReply, useExtensionRun } from './extension-run.tsx';
import { text } from './message.ts';
import { accepted, useRequest } from './request.ts';
import type { components } from './openapi.d.ts';
import { type FieldDraft, SettingControl } from './setting-control.tsx';
import { currentDraftValue, initialDraft } from './settings-form.tsx';
import { Section } from './section.tsx';

type Action = components['schemas']['ExtensionList'][number]['actions'][number];
type Key = string | number;

// A JSON argument as a shell takes it, in single quotes.
const quoted = (value: Key | JsonValue): string => `'${JSON.stringify(value).replaceAll("'", `'\\''`)}'`;

// The command line the action runs, as its confirmation shows it; `input` as a shell takes it.
const commandLine = (id: string, action: string, row: Key | undefined, input: string | undefined): string =>
  [
    'cedarloom ext run',
    id,
    action,
    ...(row === undefined ? [] : ['--row', quoted(row)]),
    ...(input === undefined ? [] : ['--input', input]),
    '--confirm',
    '--json',
  ].join(' ');

// The value an action with an input asks for, from the control its schema picks, `initial` at first; undefined while it holds
// none.
const useInput = (
  { id, action, row }: Pick<ActionProps, 'id' | 'action' | 'row'>,
  initial?: JsonValue,
): {
  field: ReturnType<typeof extensionField> | null;
  draft: FieldDraft | null;
  edit: (next: FieldDraft) => void;
  value: JsonValue | undefined;
  /** The command line that runs the action with the value. */
  line: string;
} => {
  const lineWith = (input?: string): string => commandLine(id, action.name, row, input);
  const [field] = useState(() =>
    action.input === undefined
      ? null
      : extensionField({
          name: action.name,
          description: action.description,
          schema: action.input,
          value: initial,
          command: lineWith("'<value as JSON>'"),
        }),
  );
  const [draft, edit] = useState<FieldDraft | null>(() => field && initialDraft(field));
  const value = field && draft ? currentDraftValue(field, draft) : undefined;
  return { field, draft, edit, value, line: value === undefined ? lineWith() : lineWith(quoted(value)) };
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
  input,
  disabled,
}: {
  action: Action;
  row: Key | undefined;
  input: ReturnType<typeof useInput>;
  disabled: boolean;
}): ReactNode => (
  <>
    {input.field && input.draft ? (
      <SettingControl field={input.field} draft={input.draft} disabled={disabled} onChange={input.edit} />
    ) : (
      row !== undefined && <Text size="sm">{action.description}</Text>
    )}
    {input.draft?.kind !== 'none' && <Code fz="xs">{input.line}</Code>}
  </>
);

// An action's confirmation: it names the action, its extension and the row a row action acts on, asks for the value the
// action declares and shows the command line; Run stays off while the value is missing. With `offerGrant`, an action
// without an input offers to run on a click from then on (`ext grant`), unchecked each time it opens.
const ActionAsk = ({
  action,
  row,
  named,
  initial,
  offerGrant,
  sending,
  onRun,
  onCancel,
}: {
  action: Action;
  row: Key | undefined;
  named: Named;
  initial?: JsonValue | undefined;
  offerGrant: boolean;
  sending: boolean;
  onRun: (input: JsonValue | undefined, remember: boolean) => void;
  onCancel: () => void;
}): ReactNode => {
  const input = useInput({ id: named.id, action, row }, initial);
  const [remember, setRemember] = useState(false);
  return (
    <QuestionBox
      {...askText(row, named)}
      sending={sending}
      danger={action.role === 'remove'}
      disabled={input.field !== null && input.value === undefined}
      confirmLabel={text('ui.extension.run')}
      onConfirm={() => onRun(input.value, remember)}
      onCancel={onCancel}
    >
      <ActionInput action={action} row={row} input={input} disabled={sending} />
      {offerGrant && action.input === undefined && (
        <Checkbox
          size="sm"
          label={text('ui.extension.remember')}
          description={text('ui.extension.remember.hint')}
          checked={remember}
          disabled={sending}
          onChange={(event) => setRemember(event.currentTarget.checked)}
        />
      )}
    </QuestionBox>
  );
};

// Whether an action runs on a click: granted for the approved commit, and with no input or run to ask about; the server
// refuses any other run without the confirmation.
const runsAtOnce = (action: Action): boolean =>
  action.granted === true && action.input === undefined && action.timeout === undefined;

// The one column the answers of granted actions stack in, made on first use.
const ranStack = (): HTMLElement => {
  const found = document.querySelector<HTMLElement>('.extension-ran-stack');
  if (found) return found;
  const made = document.createElement('div');
  made.className = 'extension-ran-stack';
  document.body.append(made);
  return made;
};

// A granted action's answer, above the page so a toolbar or card keeps its height: `Ran <action>` and its output, or its
// refusal without that title, until closed. The answers of several actions stack in one place (ranStack), newest at the bottom.
const RanToast = ({
  action,
  shown,
  failed,
  onClose,
}: {
  action: string;
  shown: string | undefined;
  failed: string | null;
  onClose: () => void;
}): ReactNode =>
  (shown !== undefined || failed !== null) && (
    <Portal target={ranStack()}>
      <div className="extension-ran">
        <Notification
          role="status"
          {...(failed === null ? { title: text('ui.extension.ran', { action }) } : { color: 'red' })}
          closeButtonProps={{ 'aria-label': text('ui.extension.close') }}
          onClose={onClose}
        >
          <SentAnswer shown={shown} failed={failed} />
        </Notification>
      </div>
    </Portal>
  );

/** The reads an action's answer refreshes: `['extensions', id, view]` for one view, `[]` for every read on screen. */
type ActionProps = { client: Api; id: string; refresh: readonly unknown[]; action: Action; row?: Key | undefined };

/**
 * The side column's action, on `row` for a row action, its input starting at `initial`; with `offerGrant`, its confirmation offers
 * Do not ask again, for a caller that runs a granted action without asking.
 */
type ColumnProps = ActionProps & { initial?: JsonValue | undefined; offerGrant?: boolean };

// A start's body: the confirmation, and the row key and input where the action takes them.
const startOf = (row: Key | undefined, input: JsonValue | undefined) => ({
  confirm: true as const,
  ...(row === undefined ? {} : { row }),
  ...(input === undefined ? {} : { input }),
});

// A long-running action's run, on its row and with the input it starts with.
const useActionRun = ({ client, id, refresh, action, row }: ActionProps) =>
  useExtensionRun({
    client,
    refresh,
    begin: (input: JsonValue | undefined) =>
      client.POST('/api/extensions/{id}/actions/{action}/runs', {
        params: { path: { id, action: action.name } },
        body: startOf(row, input),
      }),
  });

// A long-running action's confirmation: Run starts it, and the confirmation stays to list its lines, ask for its reply where
// it asks, and offer Stop in place of Run while it runs, with Cancel off; its output or refusal shows when it ends.
const LongActionAsk = ({
  client,
  id,
  refresh,
  action,
  row,
  named,
  initial,
  onCancel,
  onBusy,
}: ColumnProps & {
  named: Named;
  onCancel: () => void;
  onBusy?: (busy: boolean) => void;
}): ReactNode => {
  const input = useInput({ id, action, row }, initial);
  const run = useActionRun({ client, id, refresh, action, row });
  const lines = useRef<HTMLDivElement>(null);
  // The question stays open from Run on: a run started and then left could not be stopped.
  const busy = run.sending || run.running;
  useEffect(() => onBusy?.(busy), [busy, onBusy]);
  return (
    <>
      <QuestionBox
        {...askText(row, named)}
        sending={run.sending}
        locked={run.running}
        disabled={!run.running && input.field !== null && input.value === undefined}
        confirmLabel={text(run.running ? 'ui.extension.stop' : 'ui.extension.run')}
        onConfirm={() => void (run.running ? run.stop() : run.start(input.value))}
        onCancel={onCancel}
      >
        <ActionInput action={action} row={row} input={input} disabled={run.sending || run.running} />
        <RunLines action={action.name} lines={run.lines} ref={lines} />
        {action.reply !== undefined && (
          <RunReply
            action={action.name}
            lines={run.lines}
            asking={run.asking}
            schema={action.reply}
            command={input.line}
            sending={run.sending}
            onSend={(value, ask) => void run.reply(value, ask).then((taken) => taken && lines.current?.focus())}
          />
        )}
      </QuestionBox>
      {/* Below the confirmation, so the outcome showing moves none of its buttons. */}
      <SentAnswer {...run.outcome} />
    </>
  );
};

// How a run is sent: confirmed, confirmed and granted from then on, or as a granted action without the confirmation.
type How = 'confirm' | 'remember' | 'granted';

// Sends an action with its row key and input, confirmed or granted; after an answer it closes the confirmation and has the
// views of `refresh` read their data again, and after a refusal it keeps the confirmation open with the value typed in it.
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
  const queries = useQueryClient();
  const running = useRequest(async ({ input, how }: { input: JsonValue | undefined; how: How }) => {
    const params = { path: { id, action } };
    const body = {
      ...(how === 'granted' ? {} : { confirm: true as const }),
      ...(how === 'remember' ? { remember: true as const } : {}),
      ...(row === undefined ? {} : { row }),
      ...(input === undefined ? {} : { input }),
    };
    return accepted(await client.POST('/api/extensions/{id}/actions/{action}', { params, body })).output;
  });
  const run = async (input: JsonValue | undefined, how: How): Promise<void> => {
    const answered = await running.send({ input, how });
    // A grant changes the list; a granted run refused, as after a revoke in a terminal, reads it again so the button asks.
    if (how === 'remember' || (how === 'granted' && !answered))
      await queries.invalidateQueries({ queryKey: ['extensions'], exact: true });
    if (!answered) return;
    done();
    await queries.invalidateQueries({ queryKey: refresh });
  };
  return { running, run };
};

// A granted action's run on a click, which sends no confirmation, and its toast; `start` is undefined where the action is
// not granted. It lives beside the confirmation, so the list reading the grant after a first Run unmounts neither.
const useGranted = ({ client, id, refresh, action, row }: ActionProps) => {
  const [shown, setShown] = useState(false);
  const { running, run } = useRun({ client, id, refresh, action: action.name, row, done: () => undefined });
  const start = (): void => {
    setShown(true);
    void run(undefined, 'granted');
  };
  return {
    start: runsAtOnce(action) ? start : undefined,
    sending: running.sending,
    toast: shown && (
      <RanToast action={action.name} shown={running.data} failed={running.error} onClose={() => setShown(false)} />
    ),
  };
};

// Closes the question that holds the side column, which holds one, and says whether it did: one whose run is under way stays.
let leaveAsked: (() => boolean) | undefined;
let turns = 0;

/** A question's place in the side column: `turn` counts anew each time it opens and is null while it is closed. */
export const useColumn = () => {
  const [turn, setTurn] = useState<number | null>(null);
  const busy = useRef(false);
  const onBusy = useCallback((now: boolean) => {
    busy.current = now;
  }, []);
  // Closing would stop a long run, and hide the answer of another.
  const leave = useCallback((): boolean => {
    if (!busy.current) setTurn(null);
    return !busy.current;
  }, []);
  useEffect(
    () => () => {
      if (leaveAsked === leave) leaveAsked = undefined;
    },
    [leave],
  );
  /** Opens the question in place of the last one, or goes to that one where its run is under way; says whether it opened. */
  const ask = (): boolean => {
    if (leaveAsked?.() === false) {
      document.querySelector<HTMLElement>('.side-pane .question-box [tabindex="-1"]')?.focus();
      return false;
    }
    leaveAsked = leave;
    turns += 1;
    setTurn(turns);
    return true;
  };
  return { turn, ask, leave, onBusy };
};

type Column = ReturnType<typeof useColumn>;

// An action's question beside its button `trigger`, which gets the focus back from Cancel, and the run it sends: an answer closes it.
const useAskedRun = ({ client, id, refresh, action, row }: ActionProps) => {
  const { turn, ask, leave, onBusy } = useColumn();
  const trigger = useRef<HTMLButtonElement>(null);
  const done = (): void => {
    onBusy(false);
    leave();
  };
  const { running, run } = useRun({ client, id, refresh, action: action.name, row, done });
  useEffect(() => onBusy(running.sending), [running.sending, onBusy]);
  const cancel = (): void => {
    if (leave()) trigger.current?.focus();
  };
  return { asking: turn !== null, ask, cancel, onBusy, trigger, running, run };
};

// An action's button, which asks first, and only the confirmation's Run sends the request, unless the action is granted; the
// views of `refresh` read their data again after an answer. A row action's button names its row.
const ExtensionAction = ({ client, id, refresh, action, row }: ActionProps) => {
  const named = { id, action: action.name, row: String(row) };
  const { asking, ask, cancel, onBusy, trigger, running, run } = useAskedRun({ client, id, refresh, action, row });
  const granted = useGranted({ client, id, refresh, action, row });
  return (
    <Stack gap="xs" align="flex-start">
      <Group gap="sm" wrap="nowrap">
        <Button
          ref={trigger}
          variant="default"
          size="xs"
          aria-label={row === undefined ? undefined : text('ui.extension.row-action', named)}
          loading={granted.sending}
          onClick={granted.start ?? (() => void ask())}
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
        <QuestionPane title={askText(row, named).label} onClose={cancel}>
          {action.timeout === undefined ? (
            <ActionAsk
              action={action}
              row={row}
              named={named}
              offerGrant
              sending={running.sending}
              onRun={(input, remember) => void run(input, remember ? 'remember' : 'confirm')}
              onCancel={cancel}
            />
          ) : (
            <LongActionAsk {...{ client, id, refresh, action, row }} named={named} onCancel={cancel} onBusy={onBusy} />
          )}
        </QuestionPane>
      )}
      <SentAnswer shown={running.data} failed={running.error} focus />
      {granted.toast}
    </Stack>
  );
};

/**
 * The actions an extension declares for a view or a slot, other than its row actions, each run only after the owner confirms
 * it, or at once where it is granted.
 */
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

// The confirmation in the side column and then the answer, each time it opens with fresh state; a refusal keeps the value typed in it.
const ColumnBody = ({
  client,
  id,
  refresh,
  action,
  row,
  initial,
  offerGrant = false,
  close,
  onBusy,
}: ColumnProps & { close: () => void; onBusy: (busy: boolean) => void }) => {
  const named = { id, action: action.name, row: row === undefined ? '' : String(row) };
  const { running, run } = useRun({ client, id, refresh, action: action.name, row, done: () => undefined });
  const answered = running.data !== undefined;
  const long = action.timeout !== undefined;
  // A long run says so itself.
  useEffect(() => {
    if (!long) onBusy(running.sending);
  }, [long, running.sending, onBusy]);
  if (long)
    return (
      <Stack gap="md">
        {row === undefined && <Text size="sm">{action.description}</Text>}
        <LongActionAsk {...{ client, id, refresh, action, row, named, initial }} onCancel={close} onBusy={onBusy} />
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
          offerGrant={offerGrant}
          sending={running.sending}
          onRun={(input, remember) => void run(input, remember ? 'remember' : 'confirm')}
          onCancel={close}
        />
      )}
      <SentAnswer shown={running.data} failed={running.error} focus />
    </Stack>
  );
};

/**
 * An action's confirmation, input and answer in its place `column` of the side column while open, so the page around it
 * keeps its height; it runs only after the owner confirms it, and stays open while it runs, so its answer shows and it
 * cannot be sent again before that.
 */
export const ActionColumn = ({
  column: { turn, leave, onBusy },
  ...props
}: ColumnProps & { column: Column }): ReactNode =>
  turn !== null && (
    // Each question anew, so its input is its own and the focus goes back to the button that asked it.
    <QuestionPane
      key={turn}
      title={text('ui.extension.dialog', { id: props.id, action: props.action.name })}
      onClose={leave}
    >
      <ColumnBody {...props} close={leave} onBusy={onBusy} />
    </QuestionPane>
  );

/** An action's name as words in sentence case, as a manifest has no label: `add-key` reads `Add key`. */
export const actionLabel = (name: string): string => {
  const words = name.replaceAll('-', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
};

// What a button or menu entry does: `start` runs a granted action at once and else opens its confirmation; `parts` holds
// that column and the toast, so it stays mounted while a menu closes.
const useColumnAction = ({ client, id, refresh, action }: Omit<ActionProps, 'row'>) => {
  const column = useColumn();
  const granted = useGranted({ client, id, refresh, action });
  return {
    start: granted.start ?? (() => void column.ask()),
    sending: granted.sending,
    parts: (
      <>
        {granted.toast}
        <ActionColumn client={client} id={id} refresh={refresh} action={action} offerGrant column={column} />
      </>
    ),
  };
};

/**
 * An action as a toolbar or card button, labeled with its name or `label`, whose confirmation opens in the side column, or which runs
 * at once where it is granted, with its answer in a toast.
 */
export const ExtensionColumnAction = ({
  label,
  ...props
}: Omit<ActionProps, 'row'> & { label?: string }): ReactNode => {
  const { start, sending, parts } = useColumnAction(props);
  return (
    <>
      <Button variant="default" size="xs" title={props.action.description} loading={sending} onClick={start}>
        {label ?? props.action.name}
      </Button>
      {parts}
    </>
  );
};

type MenuHost = { start: () => void };

// One menu entry's column and toast, outside the dropdown; the menu starts it and learns whether it is running.
const MenuAction = ({
  ref,
  onSending,
  ...props
}: Omit<ActionProps, 'row'> & {
  ref: Ref<MenuHost>;
  onSending: (name: string, sending: boolean) => void;
}): ReactNode => {
  const { start, sending, parts } = useColumnAction(props);
  useImperativeHandle(ref, () => ({ start }));
  useEffect(() => {
    if (sending) onSending(props.action.name, true);
    return () => onSending(props.action.name, false);
  }, [sending, onSending, props.action.name]);
  return parts;
};

// The names of the menu's actions that run now, as each entry says it starts and ends.
const useRunning = () => {
  const [running, setRunning] = useState<readonly string[]>([]);
  const onSending = useCallback(
    (name: string, sending: boolean) =>
      setRunning((now) => (sending ? [...now, name] : now.filter((one) => one !== name))),
    [],
  );
  return { running, onSending };
};

/** Several of an extension's actions behind one menu button, each running as its own button would. */
export const ExtensionActionMenu = ({
  actions,
  ...props
}: Omit<ActionProps, 'row' | 'action'> & { actions: readonly Action[] }): ReactNode => {
  const hosts = useRef(new Map<string, MenuHost | null>());
  const target = useRef<HTMLButtonElement>(null);
  const start = (name: string): void => {
    target.current?.focus();
    hosts.current.get(name)?.start();
  };
  const { running, onSending } = useRunning();
  return (
    <>
      {/* Its own return of the focus comes after the question opened, and would take the focus from it. */}
      <Menu position="bottom-end" withinPortal returnFocus={false}>
        <Menu.Target>
          <Button
            ref={target}
            variant="default"
            size="xs"
            loading={running.length > 0}
            rightSection={<ChevronDown size={14} aria-hidden />}
          >
            {text('ui.extension.actions-of', { id: props.id })}
          </Button>
        </Menu.Target>
        <Menu.Dropdown>
          {actions.map((action) => (
            <Menu.Item key={action.name} onClick={() => start(action.name)}>
              <Text size="sm">{actionLabel(action.name)}</Text>
              <Text size="xs" c="dimmed" maw={280}>
                {action.description}
              </Text>
            </Menu.Item>
          ))}
        </Menu.Dropdown>
      </Menu>
      {actions.map((action) => (
        <MenuAction
          key={action.name}
          {...props}
          action={action}
          ref={(host) => void hosts.current.set(action.name, host)}
          onSending={onSending}
        />
      ))}
    </>
  );
};
