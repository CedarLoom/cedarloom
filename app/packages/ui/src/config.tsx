import './config.css';
import type { JsonValue } from '@cedarloom/core';
import { Box, Button, Code, Group, NativeSelect, Paper, Stack, Switch, Tabs, Text, TextInput } from '@mantine/core';
import { type ReactNode, type RefObject, useEffect, useRef, useState } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import {
  type AgentConfigTab,
  agentConfigTabs,
  type CompareRow,
  type ConfigInput,
  type ConfigRowModel,
  configSetCommand,
  type ConfigWriteTarget,
  needsConfigConfirm,
  type RecommendedChange,
} from './config-rows.ts';
import { type ConfigWriter, useConfigSchema, useConfigWrite, type WriteResult } from './config-write.ts';
import { ConfirmBox } from './confirm-box.tsx';
import { CopyLine } from './copy-line.tsx';
import { WithFindings } from './findings.tsx';
import { Empty } from './listing.tsx';
import { Failed, focused, Load } from './load.tsx';
import { text } from './message.ts';
import { Refused, useRequest } from './request.ts';
import { RowAction } from './row-action.tsx';
import { configRowFix } from './row-actions.ts';
import { draftOf, draftValue } from './setting-draft.ts';
import { sameSaved } from './setting-map.ts';
import { ChangedUnder } from './settings-form.tsx';

interface PendingWrite {
  target: ConfigWriteTarget;
  value: JsonValue;
  command: string;
}

// cedarloom config compare writes a fix as a command of one of these programs, else as what to do in words.
const PROGRAMS = new Set(['agy', 'cedarloom', 'claude', 'codex', 'copilot', 'git', 'opencode']);
const isCommand = (fix: string): boolean => PROGRAMS.has(fix.split(' ', 1)[0] ?? '');

const shown = (value: JsonValue | undefined): string => {
  if (value === undefined) return '';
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
      className="config-input"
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
  return { draft, under, type: (next: string) => setTyped({ draft: next, over: typed?.over ?? saved }) };
};

// Text or numeric input with a Save button for string, integer, and number settings.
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
  const { draft, under, type } = useTypedText(kind, actual);
  const parsed = draftValue(kind, draft);
  const changed = parsed !== undefined && JSON.stringify(parsed) !== JSON.stringify(actual);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (changed) onSubmit(parsed);
      }}
    >
      <Group gap={6} wrap="nowrap">
        <TextInput
          size="xs"
          className="config-input"
          aria-labelledby={id}
          disabled={disabled}
          inputMode={kind === 'string' ? undefined : 'decimal'}
          value={draft}
          onChange={(event) => type(event.currentTarget.value)}
        />
        <Button type="submit" size="xs" variant="default" disabled={disabled || !changed}>
          {text('ui.settings.save')}
        </Button>
      </Group>
      {under && <ChangedUnder value={actual} />}
    </form>
  );
};

// Dispatches to Switch, NativeSelect, or TextInput + Save based on the setting's input type.
const ConfigInputControl = ({
  id,
  input,
  actual,
  disabled,
  switchRef,
  onSubmit,
}: {
  id: string;
  input: ConfigInput;
  actual: JsonValue | undefined;
  disabled: boolean;
  switchRef: RefObject<HTMLInputElement | null>;
  onSubmit: (value: JsonValue) => void;
}): ReactNode => {
  if (input.kind === 'toggle') {
    const on = Boolean(actual);
    return (
      <Switch ref={switchRef} checked={on} disabled={disabled} aria-labelledby={id} onChange={() => onSubmit(!on)} />
    );
  }
  if (input.kind === 'choice') {
    return <ChoiceInput id={id} options={input.options} actual={actual} disabled={disabled} onSubmit={onSubmit} />;
  }
  return <TextSettingInput id={id} kind={input.draftKind} actual={actual} disabled={disabled} onSubmit={onSubmit} />;
};

// Inline confirmation inside a row before writing a security-affecting setting.
const RowConfirm = ({
  settingKey,
  value,
  command,
  sending,
  blocked,
  confirm,
  cancel,
}: {
  settingKey: string;
  value: JsonValue;
  command: string;
  sending: boolean;
  blocked: boolean;
  confirm: () => void;
  cancel: () => void;
}): ReactNode => (
  <ConfirmBox
    label={text('ui.settings.ask.label')}
    prompt={text('ui.config.confirm-one', { key: settingKey, value: shown(value) })}
    sending={sending}
    disabled={blocked}
    confirmLabel={text('ui.settings.confirm')}
    onConfirm={confirm}
    onCancel={cancel}
  >
    <Code fz="xs">{command}</Code>
  </ConfirmBox>
);

// Metadata on the left of a Config row: key, state/security badges, suggested/actual summary, and read-only fix if any.
const RowDetails = ({ client, id, model }: { client: Api; id: string; model: ConfigRowModel }): ReactNode => {
  const { row, target, security } = model;
  return (
    <div className="config-row-info">
      <Group gap="xs" wrap="wrap" align="center">
        <Code fw={600} fz="sm" id={id}>
          {row.key}
        </Code>
        <StatusBadge kind="config" status={row.state}>
          {text('ui.config.state', { state: row.state })}
        </StatusBadge>
        {security && (
          <StatusBadge kind="feature" status="security">
            {text('ui.settings.effect', { effect: 'security' })}
          </StatusBadge>
        )}
      </Group>
      {target !== null && row.state !== 'match' && row.suggested !== undefined && (
        <Text size="xs" c="dimmed" mt={4}>
          {text('ui.config.suggested', { value: shown(row.suggested) })}
        </Text>
      )}
      {target === null && (
        <Stack gap={4} mt={4}>
          <Text size="xs" c="dimmed">
            {row.state === 'match'
              ? text('ui.config.actual', { value: shown(row.actual) })
              : text('ui.config.compare', { actual: shown(row.actual), suggested: shown(row.suggested) })}
          </Text>
          {model.recommended === null && (
            <>
              <RowAction client={client} fix={configRowFix(row)} />
              {row.fix !== undefined &&
                (isCommand(row.fix) ? (
                  <CopyLine line={row.fix} />
                ) : (
                  <Text size="xs" c="dimmed">
                    {row.fix}
                  </Text>
                ))}
            </>
          )}
        </Stack>
      )}
    </div>
  );
};

// The write of one row, which throws its refusal and answers with its findings.
const useRowRequest = (applyOne: ConfigWriter['applyOne']) =>
  useRequest(async ({ write }: { write: PendingWrite; confirmed: boolean }) => {
    const result = await applyOne(write.target, write.value);
    if (!result.ok) throw new Refused(result.message);
    return result.findings;
  });

// Manages single-row write, security confirmation, and focus restoration after Cancel.
const useRowWrite = (model: ConfigRowModel, applyOne: ConfigWriter['applyOne']) => {
  const [confirming, setConfirming] = useState<PendingWrite | null>(null);
  const switchRef = useRef<HTMLInputElement>(null);
  const refocus = useRef(false);
  const writing = useRowRequest(applyOne);

  // Restore focus to a toggle switch after React commits disabled={false} on Cancel.
  useEffect(() => {
    if (confirming === null && refocus.current) {
      refocus.current = false;
      switchRef.current?.focus();
    }
  }, [confirming]);

  const send = async (write: PendingWrite, confirmed: boolean): Promise<void> => {
    await writing.send({ write, confirmed });
    setConfirming(null);
  };

  const submit = (write: PendingWrite, askFirst: boolean): void => {
    if (askFirst) {
      writing.reset();
      setConfirming(write);
      return;
    }
    void send(write, false);
  };

  const requestInput = (value: JsonValue): void => {
    if (model.target === null) return;
    const command = configSetCommand(model.row.key, value, model.target.scope);
    submit({ target: model.target, value, command }, needsConfigConfirm(model, value));
  };

  const requestRecommended = (change: RecommendedChange): void =>
    submit({ target: change.target, value: change.value, command: change.command }, change.security);

  const cancel = (): void => {
    refocus.current = true;
    setConfirming(null);
  };

  return {
    confirming,
    writing,
    switchRef,
    requestInput,
    requestRecommended,
    confirm: (write: PendingWrite) => void send(write, true),
    cancel,
  };
};

// Confirmation, error, or saved line (with findings) below a Config row.
const RowFeedback = ({
  settingKey,
  confirming,
  writing,
  blocked,
  confirm,
  cancel,
}: {
  settingKey: string;
  confirming: PendingWrite | null;
  writing: ReturnType<typeof useRowWrite>['writing'];
  blocked: boolean;
  confirm: (write: PendingWrite) => void;
  cancel: () => void;
}): ReactNode => {
  const { sending, error, data, variables } = writing;
  if (confirming !== null) {
    return (
      <RowConfirm
        settingKey={settingKey}
        value={confirming.value}
        command={confirming.command}
        sending={sending}
        blocked={blocked && !sending}
        confirm={() => confirm(confirming)}
        cancel={cancel}
      />
    );
  }
  if (error !== null) {
    return (
      <Box mt="xs">
        <Failed message={error} focus />
      </Box>
    );
  }
  if (data === undefined || variables === undefined) return null;
  return (
    <Box mt="xs">
      <WithFindings findings={data}>
        <Text size="xs" c="dimmed" tabIndex={-1} ref={variables.confirmed ? focused : undefined}>
          {text('ui.config.saved', { key: settingKey, value: shown(variables.write.value) })}
        </Text>
      </WithFindings>
    </Box>
  );
};

// Inline input and Set recommended button for one Config row.
const RowControls = ({
  id,
  model,
  busy,
  switchRef,
  onInput,
  onRecommended,
}: {
  id: string;
  model: ConfigRowModel;
  busy: boolean;
  switchRef: RefObject<HTMLInputElement | null>;
  onInput: (value: JsonValue) => void;
  onRecommended: (change: RecommendedChange) => void;
}): ReactNode => {
  const { row, input, recommended } = model;
  if (input === null && recommended === null) return null;
  return (
    <div className="config-row-controls">
      {input !== null && (
        <ConfigInputControl
          id={id}
          input={input}
          actual={row.actual}
          disabled={busy}
          switchRef={switchRef}
          onSubmit={onInput}
        />
      )}
      {recommended !== null && (
        <Button
          size="xs"
          variant="default"
          disabled={busy}
          aria-label={text('ui.config.set-one-label', { key: row.key })}
          onClick={() => onRecommended(recommended)}
        >
          {text('ui.config.set-one')}
        </Button>
      )}
    </div>
  );
};

// One row inside an agent's Config panel.
const ConfigRow = ({
  client,
  agent,
  model,
  disabled,
  applyOne,
}: {
  client: Api;
  agent: string;
  model: ConfigRowModel;
  disabled: boolean;
  applyOne: (target: ConfigWriteTarget, value: JsonValue) => Promise<WriteResult>;
}): ReactNode => {
  const { confirming, writing, switchRef, requestInput, requestRecommended, confirm, cancel } = useRowWrite(
    model,
    applyOne,
  );
  const id = `config-${agent}-${model.row.key}`;
  const busy = disabled || writing.sending || confirming !== null;

  return (
    <div className="config-row" role="group" aria-labelledby={id}>
      <div className="config-row-main">
        <RowDetails client={client} id={id} model={model} />
        <RowControls
          id={id}
          model={model}
          busy={busy}
          switchRef={switchRef}
          onInput={requestInput}
          onRecommended={requestRecommended}
        />
      </div>
      <RowFeedback
        settingKey={model.row.key}
        confirming={confirming}
        writing={writing}
        blocked={disabled}
        confirm={confirm}
        cancel={cancel}
      />
    </div>
  );
};

// List of every suggested change shown inside the Set all recommended confirmation box.
const SetAllList = ({ changes }: { changes: RecommendedChange[] }): ReactNode => (
  <ul className="config-batch-list">
    {changes.map(({ key, actual, suggested, security, command }) => (
      <li key={key}>
        <Group gap="xs" wrap="wrap" align="center">
          <Code fz="xs">{key}</Code>
          <Text component="span" size="xs">
            {text('ui.config.change-line', { actual: shown(actual), suggested: shown(suggested) })}
          </Text>
          {security && (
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

// Confirmation box, failure alert, or completion message (with findings) for Set all recommended.
const BatchFeedback = ({
  tab,
  confirming,
  writing,
  blocked,
  confirm,
  cancel,
}: {
  tab: AgentConfigTab;
  confirming: boolean;
  writing: ReturnType<typeof useBatchWrite>['writing'];
  blocked: boolean;
  confirm: () => void;
  cancel: () => void;
}): ReactNode => {
  const { sending, data } = writing;
  if (confirming && tab.recommended.length > 0) {
    return (
      <ConfirmBox
        label={text('ui.config.set-all')}
        prompt={text('ui.config.set-all-ask', { agent: tab.agent, count: tab.recommended.length })}
        sending={sending}
        disabled={blocked && !sending}
        confirmLabel={text('ui.config.set-all-confirm', { count: tab.recommended.length })}
        onConfirm={confirm}
        onCancel={cancel}
      >
        <SetAllList changes={tab.recommended} />
      </ConfirmBox>
    );
  }
  if (data === undefined) return null;
  return (
    <WithFindings findings={data.findings}>
      {data.failed === null ? (
        <Text size="sm" c="dimmed" tabIndex={-1} ref={focused}>
          {text('ui.config.set-all-done', { count: data.applied, agent: tab.agent })}
        </Text>
      ) : (
        <Failed message={data.failed.message} focus />
      )}
    </WithFindings>
  );
};

// Manages batch Set all recommended confirmation, submission, and focus restoration after Cancel.
const useBatchWrite = (recommended: RecommendedChange[], applyAll: ConfigWriter['applyAll']) => {
  const [confirming, setConfirming] = useState(false);
  const setAllRef = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  const writing = useRequest(() => applyAll(recommended));

  useEffect(() => {
    if (!confirming && refocus.current) {
      refocus.current = false;
      setAllRef.current?.focus();
    }
  }, [confirming]);

  const confirm = async (): Promise<void> => {
    await writing.send();
    setConfirming(false);
  };

  const ask = (): void => {
    writing.reset();
    setConfirming(true);
  };

  const cancel = (): void => {
    refocus.current = true;
    setConfirming(false);
  };

  return { confirming, writing, setAllRef, ask, confirm: () => void confirm(), cancel };
};

const rowNeedsSchema = (model: ConfigRowModel): boolean =>
  model.target?.kind === 'setting' || model.recommended?.target.kind === 'setting';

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
  const { confirming, writing, setAllRef, ask, confirm, cancel } = useBatchWrite(tab.recommended, writer.applyAll);
  const busy = writer.writing || confirming || writing.sending;
  return (
    <Stack gap="sm" mt="md">
      <Group justify="space-between" align="center" wrap="wrap" gap="xs">
        <Text size="sm" c="dimmed">
          {text('ui.config.summary', { differs: tab.differs, total: tab.rows.length })}
        </Text>
        {tab.recommended.length > 0 && (
          <Button ref={setAllRef} size="xs" disabled={busy || schemaPending} onClick={ask}>
            {text('ui.config.set-all')}
          </Button>
        )}
      </Group>
      <BatchFeedback
        tab={tab}
        confirming={confirming}
        writing={writing}
        blocked={writer.writing || schemaPending}
        confirm={confirm}
        cancel={cancel}
      />
      <Paper withBorder radius="md" p={0}>
        {tab.rows.map((model) => (
          <ConfigRow
            key={model.row.key}
            client={client}
            agent={tab.agent}
            model={model}
            disabled={busy || (schemaPending && rowNeedsSchema(model))}
            applyOne={writer.applyOne}
          />
        ))}
      </Paper>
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
 * The Settings Config tab: agent sub-tabs from `cedarloom config compare` with differing counts, in-place inputs fitting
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
