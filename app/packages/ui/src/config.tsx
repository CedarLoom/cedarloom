import './config.css';
import { type Finding, type JsonValue, sameSaved } from '@cedarloom/core';
import { Button, Code, Group, NativeSelect, Stack, Switch, Tabs, Text, TextInput } from '@mantine/core';
import { type ReactNode, useRef, useState } from 'react';
import type { Api } from './api.ts';
import { valueText } from './back-link.tsx';
import { StatusBadge } from './badge.tsx';
import {
  type AgentConfigTab,
  agentConfigTabs,
  type CompareRow,
  type ConfigInput,
  type ConfigRowModel,
  configSetCommand,
  type ConfigWriteTarget,
  loosensAt,
  pathOf,
  type RecommendedChange,
} from './config-rows.ts';
import { type ConfigWriter, type Replaced, useConfigSchema, useConfigWrite } from './config-write.ts';
import { CopyLine } from './copy-line.tsx';
import { Empty } from './listing.tsx';
import { Load } from './load.tsx';
import { text } from './message.ts';
import { Question } from './question.tsx';
import { Refused, useRequest } from './request.ts';
import { RowAction } from './row-action.tsx';
import { configRowFix } from './row-actions.ts';
import { type Carried, RefusedLine, SavedLine, useCarry, useLastChange } from './said.tsx';
import { draftOf, draftValue } from './setting-draft.ts';
import { SettingLine, SettingLines, SettingParts } from './setting-line.tsx';
import { Ask, ChangedUnder, holdsFrom, useFocusBack } from './setting-change.tsx';
import { type Loosening, warningsOf } from './setting-rank.ts';

interface PendingWrite {
  target: ConfigWriteTarget;
  value: JsonValue;
}

/** A looser write that is asked about, from what the setting holds to what it then does. */
interface AskedWrite extends PendingWrite {
  from: JsonValue;
  to: JsonValue;
  loosens: Loosening;
}

// `cedarloom config compare` writes a fix as a command of one of these programs, else as what to do in words.
const PROGRAMS = new Set(['agy', 'cedarloom', 'claude', 'codex', 'copilot', 'git', 'opencode']);
const isCommand = (fix: string): boolean => PROGRAMS.has(fix.split(' ', 1)[0] ?? '');

const shown = (value: JsonValue | undefined): string => {
  if (value === undefined) return '';
  if (typeof value === 'boolean') return valueText(value);
  return typeof value === 'string' ? value : JSON.stringify(value);
};

// Choice dropdown for enum settings; includes an empty placeholder when the current value is unset or unlisted.
const ChoiceInput = ({
  id,
  options,
  actual,
  disabled,
  onSubmit,
}: {
  id: string;
  options: JsonValue[];
  actual: JsonValue | undefined;
  disabled: boolean;
  onSubmit: (value: JsonValue) => void;
}): ReactNode => {
  const current = actual === undefined ? '' : JSON.stringify(actual);
  const serialized = options.map((option) => ({
    value: JSON.stringify(option),
    label: typeof option === 'string' ? option : JSON.stringify(option),
  }));
  const hasCurrent = serialized.some((item) => item.value === current);
  const data = hasCurrent ? serialized : [{ value: '', label: text('ui.settings.none') }, ...serialized];
  return (
    <NativeSelect
      size="xs"
      aria-labelledby={id}
      disabled={disabled}
      value={hasCurrent ? current : ''}
      data={data}
      onChange={(event) => {
        const picked = options.find((option) => JSON.stringify(option) === event.currentTarget.value);
        if (picked !== undefined) onSubmit(picked);
      }}
    />
  );
};

// The text of a row's input: what is typed, over the saved text as the typing began, else the saved one. Typing that the
// row holds by now is none. `under`: the row's value changed under what is typed.
const useTypedText = (kind: 'string' | 'integer' | 'number', actual: JsonValue | undefined) => {
  const saved = draftOf(kind, actual);
  const [typed, setTyped] = useState<{ draft: string; over: string } | null>(null);
  const draft = typed?.draft ?? saved;
  const under = typed !== null && typed.over !== saved;
  if (typed !== null && (typed.draft === saved || (under && sameSaved(draftValue(kind, draft), actual))))
    setTyped(null);
  return {
    draft,
    under,
    type: (next: string) => setTyped({ draft: next, over: typed?.over ?? saved }),
    drop: () => setTyped(null),
  };
};

// Text or numeric input for string, integer, and number settings, which saves on Enter or as it is left; Escape drops what is typed.
const TextSettingInput = ({
  id,
  kind,
  actual,
  disabled,
  onSubmit,
}: {
  id: string;
  kind: 'string' | 'integer' | 'number';
  actual: JsonValue | undefined;
  disabled: boolean;
  onSubmit: (value: JsonValue) => void;
}): ReactNode => {
  const { draft, under, type, drop } = useTypedText(kind, actual);
  // What was sent last: a refused text is not sent again by leaving the field.
  const sent = useRef<string | null>(null);
  const parsed = draftValue(kind, draft);
  const submit = (again: boolean): void => {
    if (disabled || parsed === undefined || sameSaved(parsed, actual) || (!again && sent.current === draft)) return;
    sent.current = draft;
    onSubmit(parsed);
  };
  return (
    <>
      <TextInput
        size="xs"
        aria-labelledby={id}
        disabled={disabled}
        inputMode={kind === 'string' ? undefined : 'decimal'}
        value={draft}
        onChange={(event) => {
          sent.current = null;
          type(event.currentTarget.value);
        }}
        onBlur={(event) => {
          // The field of a window left for another keeps the focus, and is not left.
          if (document.activeElement !== event.currentTarget) submit(false);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          if (event.key === 'Enter') {
            // Else the same press answers the question it opens, whose button has the focus by then.
            event.preventDefault();
            submit(true);
          }
          if (event.key === 'Escape') drop();
        }}
      />
      {under && <ChangedUnder value={actual} />}
    </>
  );
};

// Dispatches to Switch, NativeSelect, or TextInput based on the setting's input type.
const ConfigInputControl = ({
  id,
  input,
  actual,
  disabled,
  onSubmit,
}: {
  id: string;
  input: ConfigInput;
  actual: JsonValue | undefined;
  disabled: boolean;
  onSubmit: (value: JsonValue) => void;
}): ReactNode => {
  if (input.kind === 'toggle') {
    const on = Boolean(actual);
    return <Switch checked={on} disabled={disabled} aria-labelledby={id} onChange={() => onSubmit(!on)} />;
  }
  if (input.kind === 'choice') {
    return <ChoiceInput id={id} options={input.options} actual={actual} disabled={disabled} onSubmit={onSubmit} />;
  }
  return <TextSettingInput id={id} kind={input.draftKind} actual={actual} disabled={disabled} onSubmit={onSubmit} />;
};

// What cannot be set here, or what to do in words or as a command to copy.
const RowFix = ({ client, model: { row, recommended } }: { client: Api; model: ConfigRowModel }): ReactNode => (
  <>
    {row.state === 'match'
      ? text('ui.config.actual', { value: shown(row.actual) })
      : text('ui.config.compare', { actual: shown(row.actual), suggested: shown(row.suggested) })}
    {recommended === null && (
      <>
        <RowAction client={client} fix={configRowFix(row)} />
        {row.fix !== undefined && (isCommand(row.fix) ? <CopyLine line={row.fix} /> : <div>{row.fix}</div>)}
      </>
    )}
  </>
);

// A write made here, in words, and what its Undo writes back, null where nothing can.
interface Made {
  words: string;
  findings: readonly Finding[];
  replaced: readonly Replaced[] | null;
  /** Whether what was written affects security. */
  security: boolean;
}

// The writes of an Undo that are looser than what they replace.
const looserIn = (replaced: readonly Replaced[], security: boolean): AskedWrite[] =>
  replaced.flatMap(({ target, before, after }) => {
    const loosens = loosensAt({ target, security }, after, before);
    return loosens === null ? [] : [{ target, value: before, from: after, to: before, loosens }];
  });

// The question before an Undo that is looser: of one write at its row, of several in the side column with the commands it runs.
const undoQuestion = (
  name: string,
  replaced: readonly Replaced[],
  security: boolean,
  asked: { sending: boolean; confirm: () => void; cancel: () => void },
): ReactNode => {
  const [first] = looserIn(replaced, security);
  if (first === undefined) return null;
  if (replaced.length > 1) return <UndoQuestion name={name} replaced={replaced} {...asked} />;
  return <WriteQuestion asked={first} confirm={asked.confirm} cancel={asked.cancel} />;
};

// The question before a looser write, at its row.
const WriteQuestion = ({
  asked,
  confirm,
  cancel,
}: {
  asked: AskedWrite;
  confirm: () => void;
  cancel: () => void;
}): ReactNode => (
  <Ask
    field={{ path: pathOf(asked.target) }}
    scope={asked.target.scope}
    asked={asked}
    confirm={confirm}
    cancel={cancel}
  />
);

// A write as the next page says it, whose Undo itself checks that nothing changed since.
const carriedOf = (name: string, { words, findings, replaced, security }: Made, writer: ConfigWriter): Carried => ({
  name,
  words,
  findings,
  undo: replaced && {
    run: async () => {
      const result = await writer.takeBack(replaced);
      return result.ok ? null : result.message;
    },
    ask:
      looserIn(replaced, security).length > 0
        ? (confirm, cancel) => undoQuestion(name, replaced, security, { sending: false, confirm, cancel })
        : null,
  },
});

// The last write a control made, whether it is the page's last change, `say`, which tells of one of `name`, and `failed`,
// which tells why one was not made. A page that is left hands either to the next.
const useMade = (name: string, writer: ConfigWriter) => {
  const { isLast, mark } = useLastChange();
  const [made, setMade] = useState<(Made & { count: number; undone: boolean }) | null>(null);
  const carry = useCarry(made !== null && isLast && !made.undone ? carriedOf(name, made, writer) : null);
  const say = (next: Made, undone = false): void => {
    mark({ path: [name], scope: 'user' });
    carry(carriedOf(name, next, writer));
    setMade((now) => ({ ...next, undone, count: (now?.count ?? 0) + 1 }));
  };
  const failed = (why: string): Refused => {
    carry({ name, words: `${name}: ${why}`, failed: true, undo: null });
    return new Refused(why);
  };
  return { made: isLast ? made : null, say, failed };
};

// The question before an Undo of several writes, of which one is looser, with the commands it runs.
const UndoQuestion = ({
  name,
  replaced,
  sending,
  confirm,
  cancel,
}: {
  name: string;
  replaced: readonly Replaced[];
  sending: boolean;
  confirm: () => void;
  cancel: () => void;
}): ReactNode => (
  <Question
    label={text('ui.settings.ask.label')}
    prompt={text('ui.config.undo-ask', { key: name })}
    sending={sending}
    confirmLabel={text('ui.settings.confirm')}
    onConfirm={confirm}
    onCancel={cancel}
  >
    <ul className="config-batch-list">
      {replaced.map(({ target, before }) => {
        const key = target.kind === 'feature' ? `features.${target.feature}` : target.path.join('.');
        return (
          <li key={key}>
            <Code fz="xs">{configSetCommand(key, before, target.scope)}</Code>
          </li>
        );
      })}
    </ul>
  </Question>
);

// The Undo of the last write, which asks first where a value it brings back is looser.
const useTakeBack = (name: string, writer: ConfigWriter, { made, say, failed }: ReturnType<typeof useMade>) => {
  const [asks, setAsks] = useState(false);
  const undoing = useRequest(async (replaced: readonly Replaced[]) => {
    const result = await writer.takeBack(replaced);
    setAsks(false);
    if (!result.ok) throw failed(result.message);
    const words = text('ui.settings.undone', { key: name });
    say({ words, findings: result.findings, replaced: null, security: false }, true);
  });
  if (made === null || made.replaced === null) return { undoing, question: null, undo: null };
  const { replaced, security } = made;
  const takeBack = (): void => void undoing.send(replaced);
  const loosens = looserIn(replaced, security).length > 0;
  const cancel = (): void => setAsks(false);
  return {
    undoing,
    question: asks
      ? undoQuestion(name, replaced, security, { sending: undoing.sending, confirm: takeBack, cancel })
      : null,
    undo: undoing.sending ? null : () => (loosens ? setAsks(true) : takeBack()),
  };
};

// What a write came to, in the line under the title, with its Undo.
const Outcome = ({
  name,
  failed,
  back: { undoing, undo },
  made,
}: {
  name: string;
  /** Why the last write was refused. */
  failed: string | null;
  back: ReturnType<typeof useTakeBack>;
  made: ReturnType<typeof useMade>['made'];
}): ReactNode => {
  const refused = failed ?? undoing.error;
  return (
    <>
      {made !== null && (
        <SavedLine key={made.count} name={name} undo={undo} findings={made.findings} focus={made.undone}>
          {made.words}
        </SavedLine>
      )}
      {refused !== null && <RefusedLine message={refused} focus />}
    </>
  );
};

// The write of one row, which asks first where it is looser; the control it came from keeps the focus.
const useRowWrite = (model: ConfigRowModel, writer: ConfigWriter) => {
  const [asked, setAsked] = useState<AskedWrite | null>(null);
  const { key } = model.row;
  const tell = useMade(key, writer);
  const writing = useRequest(async ({ target, value }: PendingWrite) => {
    const result = await writer.applyOne(target, value);
    if (!result.ok) throw tell.failed(result.message);
    tell.say({
      words: `${text('ui.config.saved', { key, value: shown(value) })} ${holdsFrom(key.split('.'))}`,
      findings: result.findings,
      replaced: result.replaced,
      security: model.security,
    });
  });
  const keepFocus = useFocusBack(asked !== null || writing.sending);
  // `to` is what the setting holds once written, which null alone does not say.
  const submit = (write: PendingWrite, to: JsonValue): void => {
    keepFocus(document.activeElement);
    writing.reset();
    const from = model.row.actual ?? null;
    const loosens = loosensAt({ target: write.target, security: model.security }, from, to);
    if (loosens === null) void writing.send(write);
    else setAsked({ ...write, from, to, loosens });
  };
  return {
    asked,
    writing,
    tell,
    requestInput: (value: JsonValue): void => {
      if (model.target !== null) submit({ target: model.target, value }, value);
    },
    requestRecommended: ({ target, value, suggested }: RecommendedChange): void =>
      submit({ target, value }, value ?? suggested),
    confirm: (write: PendingWrite): void => {
      setAsked(null);
      void writing.send(write);
    },
    cancel: () => setAsked(null),
  };
};

// Whether the row of a setting that affects security says so.
const warns = (key: string): boolean => warningsOf({ path: key.split('.'), effects: ['security'] }).length > 0;

const ConfigName = ({ id, model: { row, security } }: { id: string; model: ConfigRowModel }): ReactNode => (
  <Group gap="xs" wrap="wrap" align="center">
    <Code fw={600} fz="sm" id={id}>
      {row.key}
    </Code>
    {security && warns(row.key) && (
      <StatusBadge kind="feature" status="security">
        {text('ui.settings.effect', { effect: 'security' })}
      </StatusBadge>
    )}
  </Group>
);

const TakeButton = ({ name, busy, take }: { name: string; busy: boolean; take: () => void }): ReactNode => (
  <Button
    size="compact-xs"
    variant="default"
    disabled={busy}
    aria-label={text('ui.config.set-one-label', { key: name })}
    onClick={take}
  >
    {text('ui.config.set-one')}
  </Button>
);

// A setting's name and what is suggested, its input, how it stands and the button that takes the suggestion over.
const ConfigParts = ({
  client,
  id,
  model,
  busy,
  question,
  onInput,
  onRecommended,
}: {
  client: Api;
  id: string;
  model: ConfigRowModel;
  busy: boolean;
  question: ReactNode;
  onInput: (value: JsonValue) => void;
  onRecommended: (change: RecommendedChange) => void;
}): ReactNode => {
  const { row, target, input, recommended } = model;
  const about =
    target === null ? (
      <RowFix client={client} model={model} />
    ) : (
      row.suggested !== undefined && text('ui.config.suggested', { value: shown(row.suggested) })
    );
  const state = (
    <StatusBadge kind="config" status={row.state}>
      {text('ui.config.state', { state: row.state })}
    </StatusBadge>
  );
  const take = recommended !== null && (
    <TakeButton name={row.key} busy={busy} take={() => onRecommended(recommended)} />
  );
  return (
    <SettingParts
      name={<ConfigName id={id} model={model} />}
      about={about}
      state={state}
      back={take}
      question={question}
    >
      {input !== null && (
        <ConfigInputControl id={id} input={input} actual={row.actual} disabled={busy} onSubmit={onInput} />
      )}
    </SettingParts>
  );
};

// One setting of an agent, with the question before a looser change and what the change came to.
const ConfigRow = ({
  client,
  agent,
  model,
  disabled,
  writer,
}: {
  client: Api;
  agent: string;
  model: ConfigRowModel;
  disabled: boolean;
  writer: ConfigWriter;
}): ReactNode => {
  const { asked, writing, tell, requestInput, requestRecommended, confirm, cancel } = useRowWrite(model, writer);
  const { key } = model.row;
  const back = useTakeBack(key, writer, tell);
  const id = `config-${agent}-${key}`;
  return (
    <SettingLine headedBy={id}>
      <ConfigParts
        client={client}
        id={id}
        model={model}
        busy={disabled || writing.sending || asked !== null || back.question !== null}
        question={
          asked === null ? (
            back.question
          ) : (
            <WriteQuestion asked={asked} confirm={() => confirm(asked)} cancel={cancel} />
          )
        }
        onInput={requestInput}
        onRecommended={requestRecommended}
      />
      {asked === null && <Outcome name={key} failed={writing.error} back={back} made={tell.made} />}
    </SettingLine>
  );
};

// List of every suggested change shown inside the question of Set all recommended.
const SetAllList = ({ changes }: { changes: RecommendedChange[] }): ReactNode => (
  <ul className="config-batch-list">
    {changes.map(({ key, actual, suggested, security, command }) => (
      <li key={key}>
        <Group gap="xs" wrap="wrap" align="center">
          <Code fz="xs">{key}</Code>
          <Text component="span" size="xs">
            {text('ui.config.change-line', { actual: shown(actual), suggested: shown(suggested) })}
          </Text>
          {security && warns(key) && (
            <StatusBadge kind="feature" status="security">
              {text('ui.settings.effect', { effect: 'security' })}
            </StatusBadge>
          )}
          <Code fz="xs">{command}</Code>
        </Group>
      </li>
    ))}
  </ul>
);

// The question before all suggestions of an agent are taken over.
const SetAllQuestion = ({
  tab: { agent, recommended },
  ...asked
}: { tab: AgentConfigTab } & Pick<
  Parameters<typeof Question>[0],
  'sending' | 'disabled' | 'onConfirm' | 'onCancel'
>): ReactNode => (
  <Question
    label={text('ui.config.set-all')}
    prompt={text('ui.config.set-all-ask', { agent, count: recommended.length })}
    confirmLabel={text('ui.config.set-all-confirm', { count: recommended.length })}
    {...asked}
  >
    <SetAllList changes={recommended} />
  </Question>
);

// The write of all suggestions of an agent, asked about first.
const useBatchWrite = ({ agent, rows, recommended }: AgentConfigTab, writer: ConfigWriter) => {
  const [confirming, setConfirming] = useState(false);
  const tell = useMade(agent, writer);
  const secured = new Set(rows.filter(({ security }) => security).map(({ row }) => row.key));
  const writing = useRequest(async () => {
    const { applied, findings, failed, replaced } = await writer.applyAll(recommended);
    if (applied > 0)
      tell.say({
        words: `${text('ui.config.set-all-done', { count: applied, agent })} ${text('ui.settings.holds', { from: 'now' })}`,
        findings,
        replaced,
        security: recommended.slice(0, applied).some(({ key }) => secured.has(key)),
      });
    if (failed !== null) throw tell.failed(failed.message);
  });
  const keepFocus = useFocusBack(confirming || writing.sending);
  return {
    confirming,
    writing,
    tell,
    ask: (): void => {
      keepFocus(document.activeElement);
      writing.reset();
      setConfirming(true);
    },
    confirm: () => void writing.send().then(() => setConfirming(false)),
    cancel: () => setConfirming(false),
  };
};

const rowNeedsSchema = (model: ConfigRowModel): boolean =>
  model.target?.kind === 'setting' || model.recommended?.target.kind === 'setting';

// How many settings differ, and the button that takes every suggestion over.
const Summary = ({ tab, off, ask }: { tab: AgentConfigTab; off: boolean; ask: () => void }): ReactNode => (
  <Group justify="space-between" align="center" wrap="wrap" gap="xs">
    <Text size="sm" c="dimmed">
      {text('ui.config.summary', { differs: tab.differs, total: tab.rows.length })}
    </Text>
    {/* It stays, so the row does not shrink as the last suggestion is taken over. */}
    <Button size="xs" disabled={off || tab.recommended.length === 0} onClick={ask}>
      {text('ui.config.set-all')}
    </Button>
  </Group>
);

// Panel for one agent sub-tab: summary, Set all recommended toolbar + confirmation, and compact setting rows.
const AgentPanel = ({
  client,
  tab,
  writer,
  schemaPending,
}: {
  client: Api;
  tab: AgentConfigTab;
  writer: ConfigWriter;
  schemaPending: boolean;
}): ReactNode => {
  const { confirming, writing, tell, ask, confirm, cancel } = useBatchWrite(tab, writer);
  const back = useTakeBack(tab.agent, writer, tell);
  const busy = writer.writing || confirming || writing.sending;
  return (
    <Stack gap="sm" mt="md">
      <Summary tab={tab} off={busy || schemaPending} ask={ask} />
      {confirming && tab.recommended.length > 0 && (
        <SetAllQuestion
          tab={tab}
          sending={writing.sending}
          disabled={(writer.writing || schemaPending) && !writing.sending}
          onConfirm={confirm}
          onCancel={cancel}
        />
      )}
      {back.question}
      <Outcome name={tab.agent} failed={writing.error} back={back} made={tell.made} />
      <SettingLines>
        {tab.rows.map((model) => (
          <ConfigRow
            key={model.row.key}
            client={client}
            agent={tab.agent}
            model={model}
            disabled={busy || (schemaPending && rowNeedsSchema(model))}
            writer={writer}
          />
        ))}
      </SettingLines>
    </Stack>
  );
};

// Agent sub-tabs view once compare rows have loaded; keeps write serialization across tab switches.
const Compared = ({ client, rows }: { client: Api; rows: CompareRow[] }): ReactNode => {
  const { schema, pending: schemaPending } = useConfigSchema(client);
  const writer = useConfigWrite(client);
  const tabs = agentConfigTabs(rows, schema);
  const [selected, setSelected] = useState<string | null>(null);
  const active = tabs.find(({ agent }) => agent === selected)?.agent ?? tabs[0]?.agent ?? null;
  const activeTab = tabs.find(({ agent }) => agent === active);

  return (
    <Stack gap="md">
      <Text>{text('ui.config.intro')}</Text>
      {tabs.length === 0 ? (
        <Empty>{text('ui.empty')}</Empty>
      ) : (
        <Tabs className="config-agent-tabs" variant="pills" value={active} keepMounted={false} onChange={setSelected}>
          <Tabs.List aria-label={text('ui.config.agents')}>
            {tabs.map(({ agent, differs }) => (
              <Tabs.Tab key={agent} value={agent}>
                <Group gap={6} wrap="nowrap">
                  <span>{agent}</span>
                  <span className="config-tab-count" data-differs={differs > 0}>
                    {differs}
                  </span>
                </Group>
              </Tabs.Tab>
            ))}
          </Tabs.List>
          {activeTab !== undefined && (
            <Tabs.Panel value={activeTab.agent}>
              <AgentPanel
                key={activeTab.agent}
                client={client}
                tab={activeTab}
                writer={writer}
                schemaPending={schemaPending}
              />
            </Tabs.Panel>
          )}
        </Tabs>
      )}
    </Stack>
  );
};

/**
 * The suggestions of Settings, under sessions and sandbox: agent sub-tabs from `cedarloom config compare` with differing counts, in-place inputs fitting
 * each setting's type, per-row Set recommended actions, and Set all recommended with batch confirmation, writing only
 * through `cedarloom config set`.
 */
export const Config = ({ client }: { client: Api }): ReactNode => {
  return (
    <Load queryKey={['config']} request={() => client.GET('/api/config')}>
      {({ rows }) => <Compared client={client} rows={rows} />}
    </Load>
  );
};
