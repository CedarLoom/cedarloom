import './triggers.css';
import { type ConfigScope, triggerOverride } from '@cedarloom/core';
import { Anchor, Box, Button, Checkbox, Code, Group, Paper, Stack, Switch, Text, Title } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { Choice } from './choice.tsx';
import { cloneQuery, configKey } from './config-clone.ts';
import { QuestionBox } from './question.tsx';
import { type CallResult, ResultLine } from './said.tsx';
import { dataOf, Failed, Load, useAnswer, useFailureOf } from './load.tsx';
import { text } from './message.ts';
import { ScopePick } from './scope-pick.tsx';
import {
  buildPutBody,
  draftFromRow,
  duplicateDraft,
  emptyDraft,
  fieldOf,
  filterByFlow,
  flowMayDiffer,
  formatFilter,
  formatWindow,
  isSwitchedOn,
  removeTrigger,
  replacedStep,
  runsByHand,
  runTrigger,
  saveTrigger,
  switchDraftScope,
  testTrigger,
  toggleTrigger,
  type TriggerDraft,
  type TriggerList,
  type TriggerPutBody,
  type TriggerRow,
  type TriggerSets,
  type TriggerSource,
  triggersQueryKey,
} from './trigger-draft.ts';
import { type FieldError, TriggerModal, useEvents } from './trigger-modal.tsx';
import { deleteStep, isStepFlow, newStepFlowId, readStep, type ReadStep, saveStep } from './trigger-step.ts';
import { whenText } from './trigger-when.ts';
import type { TriggersSearch } from './view-search.ts';
import type { WatchedRepos } from './watched-repos.ts';

// What a card shows for a call's result: the error of a failed one, else what `done` makes of its data.
const feedbackOf = <T,>(
  res: { ok: true; data: T } | { ok: false; error: string },
  done: (data: T) => CallResult,
): CallResult => (res.ok ? done(res.data) : { tone: 'bad', message: res.error });

const startedFeedback = ({ runId }: { runId: string }): CallResult => ({
  tone: 'ok',
  message: text('ui.triggers.run-started', { runId }),
});

const TriggerCloneChoice = ({
  watched,
  clone,
  onPick,
}: {
  watched: WatchedRepos;
  clone: string | undefined;
  onPick: (next: string | undefined) => void;
}): ReactNode => {
  const repos = (dataOf(watched.answered)?.repos ?? []).filter((entry) => entry.clone !== null).map((e) => e.repo);
  const selected = repos.find((name) => name.toLowerCase() === clone?.toLowerCase()) ?? clone ?? '';
  const items = selected === '' || repos.includes(selected) ? ['', ...repos] : ['', selected, ...repos];
  return (
    <Box maw={320}>
      <Choice
        name={text('ui.settings.clone')}
        value={selected}
        values={items}
        label={(repo) => (repo === '' ? text('ui.settings.clone-none') : repo)}
        choose={(repo) => onPick(repo === '' ? undefined : repo)}
      />
    </Box>
  );
};

const MetaField = ({ label, value, note }: { label: string; value: ReactNode; note?: string }): ReactNode => (
  <div className="triggers-field">
    <Text size="xs" c="dimmed">
      {label}
    </Text>
    <Text size="sm" className="triggers-field-value">
      {value}
    </Text>
    {note !== undefined && (
      <Text size="xs" c="dimmed">
        {note}
      </Text>
    )}
  </div>
);

interface CardProps {
  client: Api;
  clone: string | undefined;
  scope: ConfigScope;
  row: TriggerRow;
  // What each scope sets on the trigger, null until the settings are read.
  sets: TriggerSets | null;
  onEdit: (row: TriggerRow, sets: TriggerSets | null) => void;
  onDuplicate: (row: TriggerRow) => void;
  onChanged: () => void;
  // Shows the result of a delete above the list and moves the focus to it, as the card it is about may be gone.
  onDeleted: (notice: CallResult) => void;
}

const dryRunFeedback = (d: { wouldRun: boolean; readyChecks: number; reasons: string[] }): CallResult => ({
  tone: d.wouldRun ? 'ok' : 'info',
  message: d.wouldRun
    ? text('ui.triggers.test-ok', { checks: d.readyChecks })
    : text('ui.triggers.test-blocked', { reasons: d.reasons.join('; ') }),
});

// A trigger's delete, and why its one-step flow was `kept`, null where it was not.
const deletedFeedback = (name: string, layer: ConfigScope, kept: string | null): CallResult => {
  const deleted = text('ui.triggers.deleted', { name, layer });
  return kept === null ? { tone: 'ok', message: deleted } : { tone: 'bad', message: `${deleted} ${kept}` };
};

// The confirm step of a card: `ask` opens it from a button, which gets the focus back once the step is over and it takes one again.
const useConfirming = (busy: boolean) => {
  const [confirming, setConfirming] = useState<'delete' | 'run' | null>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (confirming !== null || busy) return;
    opener.current?.focus();
    opener.current = null;
  }, [confirming, busy]);
  return {
    confirming,
    ask: (step: 'delete' | 'run', from: HTMLButtonElement): void => {
      opener.current = from;
      setConfirming(step);
    },
    close: (): void => setConfirming(null),
    /** Leaves the focus where it goes next. */
    forget: (): void => {
      opener.current = null;
    },
  };
};

const useCardActions = ({ client, clone, scope, row, onChanged, onDeleted }: CardProps) => {
  const [busy, setBusy] = useState<'toggle' | 'test' | 'run' | 'delete' | null>(null);
  const [feedback, setFeedback] = useState<CallResult>(null);
  const { confirming, ask, close, forget } = useConfirming(busy !== null);
  const runToggle = async (enabled: boolean): Promise<void> => {
    setBusy('toggle');
    setFeedback(null);
    const res = await toggleTrigger(client, clone, row.name, { enabled, scope });
    setBusy(null);
    setFeedback(
      feedbackOf(res, ({ effective }) => ({
        tone: 'info',
        message: text('ui.triggers.toggled', { scope, state: effective ? 'on' : 'off' }),
      })),
    );
    if (res.ok) onChanged();
  };
  const runDry = async (): Promise<void> => {
    setBusy('test');
    setFeedback(null);
    const res = await testTrigger(client, clone, row.name);
    setBusy(null);
    setFeedback(feedbackOf(res, dryRunFeedback));
  };
  const runNow = async (): Promise<void> => {
    setBusy('run');
    setFeedback(null);
    const res = await runTrigger(client, clone, row.name);
    setBusy(null);
    close();
    setFeedback(feedbackOf(res, startedFeedback));
    if (res.ok) onChanged();
  };
  // Deletes the entry of the layer the card names; where a lower layer still sets the trigger, the card stays, naming that layer.
  // A default trigger no layer changed has none, and its card shows no Delete button. withStep: its one-step flow goes too.
  const runDelete = async (withStep: boolean): Promise<void> => {
    if (row.layer === 'default') return;
    setBusy('delete');
    setFeedback(null);
    const res = await removeTrigger(client, clone, row.name, row.layer);
    const kept = res.ok && withStep ? await deleteStep(client, clone, row.flow) : null;
    setBusy(null);
    if (res.ok) forget();
    close();
    setFeedback(feedbackOf(res, () => null));
    if (!res.ok) return;
    onDeleted(deletedFeedback(row.name, row.layer, kept));
    onChanged();
  };
  return { busy, feedback, confirming, ask, close, runToggle, runDry, runNow, runDelete };
};

const CardTitle = ({ id, row }: { id: string; row: TriggerRow }): ReactNode => (
  <Group gap="xs" wrap="wrap">
    <Title order={3} size="h5" id={id}>
      <Code fz="inherit">{row.name}</Code>
    </Title>
    <StatusBadge kind="trigger" status={isSwitchedOn(row) ? 'on' : 'off'}>
      {text('ui.triggers.state', { state: isSwitchedOn(row) ? 'on' : 'off' })}
    </StatusBadge>
    {row.workMode !== null && (
      <Text span size="xs" c="dimmed">
        {text('ui.triggers.mode', { mode: row.workMode })}
      </Text>
    )}
    {row.builtin && (
      <StatusBadge kind="trigger" status="builtin">
        {text('ui.triggers.builtin')}
      </StatusBadge>
    )}
    {!row.supported && (
      <StatusBadge kind="trigger" status="unsupported">
        {text('ui.triggers.unsupported')}
      </StatusBadge>
    )}
  </Group>
);

// Test and Try it now, which need the clone the trigger runs in; Try it now only where the CLI starts the trigger by hand.
const DryRunButtons = ({
  hasClone,
  byHand,
  actions,
}: {
  hasClone: boolean;
  byHand: boolean;
  actions: ReturnType<typeof useCardActions>;
}): ReactNode => (
  <>
    <Button
      size="compact-xs"
      variant="default"
      disabled={!hasClone || actions.busy !== null}
      loading={actions.busy === 'test'}
      onClick={() => void actions.runDry()}
    >
      {text('ui.triggers.action.test')}
    </Button>
    {byHand && (
      <Button
        size="compact-xs"
        variant="default"
        disabled={!hasClone || actions.busy !== null || actions.confirming !== null}
        onClick={(event) => actions.ask('run', event.currentTarget)}
      >
        {text('ui.triggers.action.run')}
      </Button>
    )}
  </>
);

const CardControls = ({
  row,
  sets,
  hasClone,
  scope,
  actions,
  onEdit,
  onDuplicate,
}: Pick<CardProps, 'row' | 'sets' | 'scope' | 'onEdit' | 'onDuplicate'> & {
  hasClone: boolean;
  actions: ReturnType<typeof useCardActions>;
}): ReactNode => {
  const { busy, runToggle } = actions;
  const canToggle = busy === null && !(scope === 'project' && !isSwitchedOn(row)) && (hasClone || scope === 'user');
  return (
    <Group gap="xs" wrap="wrap">
      <Switch
        aria-label={text('ui.triggers.toggle-aria', { name: row.name })}
        checked={isSwitchedOn(row)}
        disabled={!canToggle}
        onChange={(e) => void runToggle(e.currentTarget.checked)}
      />
      <DryRunButtons hasClone={hasClone} byHand={runsByHand(row)} actions={actions} />
      <Button
        size="compact-xs"
        variant="default"
        // A default trigger's form starts from what the scope sets.
        disabled={busy !== null || (row.builtin && sets === null)}
        onClick={() => onEdit(row, sets)}
      >
        {text('ui.triggers.action.edit')}
      </Button>
      {!row.builtin && (
        <Button size="compact-xs" variant="default" disabled={busy !== null} onClick={() => onDuplicate(row)}>
          {text('ui.triggers.action.duplicate')}
        </Button>
      )}
      {row.layer !== 'default' && <DeleteButton row={row} hasClone={hasClone} actions={actions} />}
    </Group>
  );
};

// Opens the confirm step; the entry goes from the layer the card names, which needs the clone unless it is the user config.
const DeleteButton = ({
  row,
  hasClone,
  actions,
}: {
  row: TriggerRow;
  hasClone: boolean;
  actions: ReturnType<typeof useCardActions>;
}): ReactNode => (
  <Button
    size="compact-xs"
    variant="default"
    color="red"
    disabled={actions.busy !== null || actions.confirming !== null || !(hasClone || row.layer === 'user')}
    onClick={(event) => actions.ask('delete', event.currentTarget)}
  >
    {text('ui.triggers.action.delete')}
  </Button>
);

const setBy = (layer: TriggerRow['layer']): string =>
  text('ui.agents.layer', { layer: text('ui.triggers.layer', { layer }) });

// What a scope sets on the trigger: its switch, its flow, and the names of its other keys.
const setHere = ({ enabled, flow, ...others }: TriggerSets[ConfigScope]): string => {
  const parts = [
    ...(enabled === undefined ? [] : [text('ui.triggers.state', { state: enabled ? 'on' : 'off' })]),
    ...(flow === undefined ? [] : [flow]),
    ...Object.keys(others),
  ];
  return parts.length === 0 ? text('ui.triggers.inherits') : parts.join(', ');
};

// The flow's display name first, then its id; the id alone when the flow does not load.
const FlowLink = ({ row, clone }: Pick<CardProps, 'row' | 'clone'>): ReactNode => (
  <Anchor size="sm" renderRoot={(linkProps) => <Link to="/flows" search={{ id: row.flow, clone }} {...linkProps} />}>
    {row.flowName === null ? (
      <Code fz="inherit">{row.flow}</Code>
    ) : (
      <>
        {row.flowName} <Code fz="inherit">{row.flow}</Code>
      </>
    )}
  </Anchor>
);

const CardGrid = ({ row, clone, scope, sets }: Pick<CardProps, 'row' | 'clone' | 'scope' | 'sets'>): ReactNode => {
  const none = text('ui.settings.none');
  return (
    <div className="triggers-grid">
      <MetaField
        label={text('ui.triggers.field.state')}
        value={text('ui.triggers.state', { state: isSwitchedOn(row) ? 'on' : 'off' })}
        note={setBy(row.enabledLayer)}
      />
      <MetaField
        label={text('ui.triggers.field.flow')}
        value={<FlowLink row={row} clone={clone} />}
        note={flowMayDiffer(row) ? text('ui.triggers.flow-picked') : setBy(row.flowLayer)}
      />
      <MetaField label={text('ui.triggers.field.here', { scope })} value={sets === null ? '…' : setHere(sets[scope])} />
      <MetaField label={text('ui.triggers.field.starts')} value={whenText(row)} note={row.trigger} />
      {!row.builtin && <MetaField label={text('ui.triggers.field.step')} value={row.step ?? none} />}
      <MetaField label={text('ui.triggers.field.filter')} value={formatFilter(row.filter) ?? none} />
      <MetaField label={text('ui.triggers.field.active-hours')} value={row.activeHours ?? none} />
      <MetaField label={text('ui.triggers.field.window')} value={formatWindow(row.maxRunsPerWindow) ?? none} />
    </div>
  );
};

// Asks before the trigger's entry goes, and offers to delete the one-step flow with it, where the same layer names both.
const DeleteConfirm = ({
  row,
  actions,
}: {
  row: TriggerRow;
  actions: ReturnType<typeof useCardActions>;
}): ReactNode => {
  const own = isStepFlow(row.flow) && row.flowLayer === row.layer;
  const [withStep, setWithStep] = useState(own);
  return (
    <QuestionBox
      label={text('ui.triggers.delete-label', { name: row.name })}
      prompt={text('ui.triggers.delete-prompt', { name: row.name, layer: row.layer })}
      sending={actions.busy === 'delete'}
      confirmLabel={text('ui.triggers.action.delete')}
      onConfirm={() => void actions.runDelete(withStep)}
      onCancel={actions.close}
    >
      {own && (
        <Checkbox
          label={text('ui.triggers.delete-flow', { flow: row.flowName ?? row.flow })}
          description={text('ui.triggers.delete-flow-hint')}
          checked={withStep}
          disabled={actions.busy !== null}
          onChange={(e) => setWithStep(e.currentTarget.checked)}
        />
      )}
    </QuestionBox>
  );
};

const RunConfirm = ({ row, actions }: { row: TriggerRow; actions: ReturnType<typeof useCardActions> }): ReactNode => (
  <QuestionBox
    label={text('ui.triggers.try-label', { name: row.name })}
    prompt={text('ui.triggers.try-prompt')}
    sending={actions.busy === 'run'}
    confirmLabel={text('ui.triggers.action.run')}
    onConfirm={() => void actions.runNow()}
    onCancel={actions.close}
  >
    {null}
  </QuestionBox>
);

const TriggerCard = (props: CardProps): ReactNode => {
  const { clone, scope, row, sets, onEdit, onDuplicate } = props;
  const actions = useCardActions(props);
  const { feedback, confirming } = actions;
  const id = `trigger-card-${row.name}`;
  return (
    <Paper withBorder radius="md" p="md" role="group" aria-labelledby={id}>
      <Stack gap="sm">
        <Group justify="space-between" wrap="wrap" gap="xs">
          <CardTitle id={id} row={row} />
          <CardControls
            row={row}
            sets={sets}
            hasClone={clone !== undefined}
            scope={scope}
            actions={actions}
            onEdit={onEdit}
            onDuplicate={onDuplicate}
          />
        </Group>
        <CardGrid row={row} clone={clone} scope={scope} sets={sets} />
        {confirming === 'delete' && <DeleteConfirm row={row} actions={actions} />}
        {confirming === 'run' && <RunConfirm row={row} actions={actions} />}
        {!row.supported && row.unsupportedReason !== null && (
          <Text size="xs" c="dimmed">
            {row.unsupportedReason}
          </Text>
        )}
        <ResultLine result={feedback} />
      </Stack>
    </Paper>
  );
};

interface ViewProps {
  client: Api;
  watched: WatchedRepos;
  search: TriggersSearch;
}

/** Whether a trigger named `name` is already present in the cached `/api/triggers` list for `clone`. */
export const hasCachedTrigger = (
  queries: ReturnType<typeof useQueryClient>,
  clone: string | undefined,
  name: string,
): boolean => {
  const cached = queries.getQueryData<{ answer?: { data?: TriggerList } }>(triggersQueryKey(clone));
  return (cached?.answer?.data?.triggers ?? []).some((row) => row.name === name);
};

interface EditorState {
  clone: string | undefined;
  draft: TriggerDraft | null;
  source: TriggerSource | null;
  byScope: Partial<Record<ConfigScope, TriggerDraft>>;
  busy: boolean;
  error: FieldError | null;
}

const EMPTY_EDITOR: EditorState = {
  clone: undefined,
  draft: null,
  source: null,
  byScope: {},
  busy: false,
  error: null,
};

const openedEditor = (
  clone: string | undefined,
  draft: TriggerDraft,
  source: TriggerSource | null,
  failed: string | null,
): EditorState => ({
  ...EMPTY_EDITOR,
  clone,
  draft,
  source,
  byScope: { [draft.scope]: draft },
  error: failed === null ? null : { field: 'form', message: failed },
});

const applyScope = (s: EditorState, next: ConfigScope): EditorState => {
  if (s.draft === null) return s;
  const target = switchDraftScope(s.draft, s.source, next, s.byScope);
  return { ...s, draft: target, byScope: { ...s.byScope, [next]: target } };
};

const prepareSubmit = (
  queries: ReturnType<typeof useQueryClient>,
  owner: string | undefined,
  draft: TriggerDraft,
): { ok: true; name: string; body: TriggerPutBody } | { ok: false; error: FieldError } => {
  const name = draft.name.trim();
  if (draft.isNew && hasCachedTrigger(queries, owner, name)) {
    return { ok: false, error: { field: 'name', message: text('ui.triggers.err.duplicate', { name }) } };
  }
  const built = buildPutBody(draft);
  if (built.ok) return { ok: true, name, body: built.body };
  return { ok: false, error: { field: fieldOf(built.errorKey), message: text(built.errorKey) } };
};

type Submitted = { ok: true } | { ok: false; error: string };

// Writes the trigger and the flow of its one step. A new flow comes first, as the trigger names it, and goes again where the trigger is
// refused and does not name it. A flow the trigger already runs comes last, so a refused trigger leaves it as it was.
const writeTrigger = async (
  client: Api,
  { clone, source }: Pick<EditorState, 'clone' | 'source'>,
  draft: TriggerDraft,
  { name, body }: { name: string; body: TriggerPutBody },
): Promise<Submitted> => {
  if (draft.run === 'flow' || body.scope === 'project') return saveTrigger(client, clone, name, body);
  const before = replacedStep(draft, source);
  if (before !== null) {
    const res = await saveTrigger(client, clone, name, { ...body, flow: before.id });
    if (!res.ok) return res;
    const refused = await saveStep(client, clone, draft, before);
    return refused === null ? res : { ok: false, error: text('ui.triggers.step-unsaved', { error: refused }) };
  }
  const flow = newStepFlowId(name);
  const refused = await saveStep(client, clone, draft, { id: flow, planHash: 'none' });
  if (refused !== null) return { ok: false, error: refused };
  const res = await saveTrigger(client, clone, name, { ...body, flow });
  if (res.ok) return res;
  const left = await deleteStep(client, clone, flow);
  return { ok: false, error: left === null ? res.error : `${res.error} ${left}` };
};

const refreshReads = (queries: ReturnType<typeof useQueryClient>): void =>
  ['triggers', 'settings', 'flows'].forEach((read) => void queries.invalidateQueries({ queryKey: [read] }));

// The form's state, which a change of repository or reset clears; an answer to an older token no longer counts.
const useEditorState = (clone: string | undefined, onNotice: (notice: CallResult) => void) => {
  const [state, setState] = useState<EditorState>(EMPTY_EDITOR);
  const tokenRef = useRef(0);
  const cloneRef = useRef(clone);
  cloneRef.current = clone;
  const reset = () => {
    tokenRef.current += 1;
    onNotice(null);
    setState(EMPTY_EDITOR);
  };
  useEffect(reset, [clone]);
  return { state, setState, tokenRef, cloneRef, reset };
};

const useTriggerEditor = (client: Api, clone: string | undefined, onNotice: (notice: CallResult) => void) => {
  const queries = useQueryClient();
  const { state, setState, tokenRef, cloneRef, reset } = useEditorState(clone, onNotice);
  const refresh = () => refreshReads(queries);
  // Saves the draft, then with `run` starts the saved trigger once.
  const submit = async (run: boolean): Promise<void> => {
    if (state.draft === null || state.busy) return;
    if (state.clone !== cloneRef.current) {
      reset();
      return;
    }
    const owner = state.clone;
    const prepared = prepareSubmit(queries, owner, state.draft);
    if (!prepared.ok) {
      setState((s) => ({ ...s, error: prepared.error }));
      return;
    }
    const token = ++tokenRef.current;
    setState((s) => ({ ...s, busy: true, error: null }));
    const res = await writeTrigger(client, state, state.draft, prepared);
    const tried = res.ok && run ? await runTrigger(client, owner, prepared.name) : null;
    if (tokenRef.current === token) {
      setState((s) => (res.ok ? EMPTY_EDITOR : { ...s, busy: false, error: { field: 'form', message: res.error } }));
      // The form is gone once the trigger is saved, so its run's start or refusal shows above the list.
      if (tried !== null) onNotice(feedbackOf(tried, startedFeedback));
    }
    // Also after a refusal, as the trigger can be saved while its changed step is not.
    refresh();
  };
  const openWith = (initial: TriggerDraft, source: TriggerSource | null, failed: string | null = null) => {
    reset();
    setState(openedEditor(clone, initial, source, failed));
  };
  // Opens the form of `row` once its one-step flow, if it runs one, is read; one that is not read shows as the flow it is, with why.
  const openRow = async (row: TriggerRow, open: (own: ReadStep | null, failed: string | null) => void) => {
    const token = ++tokenRef.current;
    const read = await readStep(client, clone, row.flow);
    if (tokenRef.current === token) open(read.ok ? read.data : null, read.ok ? null : read.error);
  };
  return {
    ...state,
    setDraft: (next: TriggerDraft) =>
      setState((s) => ({ ...s, draft: next, byScope: { ...s.byScope, [next.scope]: next } })),
    switchScope: (next: ConfigScope) => setState((s) => applyScope(s, next)),
    openNew: (flow: string | undefined, scope: ConfigScope) => openWith(emptyDraft(flow, scope), null),
    openEdit: ({ row, sets }: Omit<TriggerSource, 'own'>, scope: ConfigScope) =>
      void openRow(row, (own, failed) => openWith(draftFromRow(row, scope, sets, own), { row, sets, own }, failed)),
    openDuplicate: (row: TriggerRow, scope: ConfigScope) =>
      void openRow(row, (own, failed) => openWith(duplicateDraft(row, scope, own), null, failed)),
    close: reset,
    submit,
    refresh,
  };
};

const TriggersListBody = ({
  data,
  flow,
  clone,
  scope,
  client,
  setsOf,
  onEdit,
  onDuplicate,
  onChanged,
  onDeleted,
}: Omit<CardProps, 'row' | 'sets'> & {
  data: TriggerList;
  flow: string | undefined;
  setsOf: (name: string) => TriggerSets | null;
}): ReactNode => {
  const visible = filterByFlow(data.triggers, flow);
  // The flow filtered to by its display name, then its id, as a trigger card shows it.
  const name = visible.find((row) => row.flowName !== null)?.flowName;
  return (
    <Stack gap="sm">
      {flow !== undefined && (
        <div className="triggers-filter-bar">
          <Text size="sm">
            {text('ui.triggers.filtered', { flow: name === undefined ? flow : `${name} (${flow})` })}
          </Text>
          <Anchor size="sm" renderRoot={(linkProps) => <Link to="/triggers" search={{ clone }} {...linkProps} />}>
            {text('ui.triggers.clear-filter')}
          </Anchor>
        </div>
      )}
      {visible.length === 0 && <Text c="dimmed">{text('ui.triggers.empty')}</Text>}
      {visible.map((row) => (
        <TriggerCard
          key={row.name}
          client={client}
          clone={clone}
          scope={scope}
          row={row}
          sets={setsOf(row.name)}
          onEdit={onEdit}
          onDuplicate={onDuplicate}
          onChanged={onChanged}
          onDeleted={onDeleted}
        />
      ))}
    </Stack>
  );
};

const TriggersToolbar = ({
  watched,
  search,
  onAdd,
}: {
  watched: WatchedRepos;
  search: TriggersSearch;
  onAdd: () => void;
}): ReactNode => {
  const navigate = useNavigate();
  const flowsBack = search.flow === undefined ? { clone: search.clone } : { id: search.flow, clone: search.clone };
  return (
    <>
      <Group justify="space-between" align="flex-end" wrap="wrap" gap="sm">
        <Group align="flex-end" wrap="wrap" gap="sm">
          <TriggerCloneChoice
            watched={watched}
            clone={search.clone}
            onPick={(clone) => void navigate({ to: '/triggers', search: { ...search, clone } })}
          />
          <Anchor
            className="lone-link"
            size="sm"
            pb={6}
            renderRoot={(linkProps) => <Link to="/flows" search={flowsBack} {...linkProps} />}
          >
            {text('ui.triggers.back-to-flows')}
          </Anchor>
        </Group>
        <Button onClick={onAdd}>{text('ui.triggers.action.add')}</Button>
      </Group>
      {search.clone === undefined && (
        <Text size="xs" c="dimmed">
          {text('ui.triggers.clone-hint')}
        </Text>
      )}
    </>
  );
};

/** Each trigger's entry in each scope, by its name, null while unread or unreadable, and why the read failed. */
const useSets = (client: Api, clone: string | undefined) => {
  const { answered } = useAnswer(configKey('settings', clone), () =>
    client.GET('/api/settings', { params: { query: cloneQuery(clone) } }),
  );
  const values = dataOf(answered)?.values;
  const setsOf = (name: string): TriggerSets | null => {
    if (values === undefined) return null;
    const user = triggerOverride(values.user, name);
    const owner = triggerOverride(values.owner, name);
    const local = triggerOverride(values.local, name);
    const project = triggerOverride(values.project, name);
    return user && owner && local && project ? { user, owner, local, project } : null;
  };
  return { setsOf, failed: useFailureOf()(answered) };
};

// The result shown above the list, and `tell`, which shows one and moves the focus to it.
const useNotice = () => {
  const [notice, setNotice] = useState<CallResult>(null);
  const line = useRef<HTMLDivElement>(null);
  return {
    setNotice,
    tell: (next: CallResult): void => {
      setNotice(next);
      line.current?.focus();
    },
    shown: (
      <div ref={line} tabIndex={-1}>
        <ResultLine result={notice} />
      </div>
    ),
  };
};

/** Declarative flow triggers view (`/triggers`), supporting `?flow=<id>` filtering and CRUD/test/run actions. */
export const TriggersView = ({ client, watched, search }: ViewProps): ReactNode => {
  const [scope, setScope] = useState<ConfigScope>('user');
  const effectiveScope: ConfigScope = search.clone === undefined ? 'user' : scope;
  const { setNotice, tell, shown } = useNotice();
  const editor = useTriggerEditor(client, search.clone, setNotice);
  // Asked for before the form opens, so the form shows its fields at once.
  useEvents({ client, clone: search.clone });
  const { setsOf, failed } = useSets(client, search.clone);
  return (
    <Stack gap="md">
      <TriggersToolbar watched={watched} search={search} onAdd={() => editor.openNew(search.flow, effectiveScope)} />
      <ScopePick repo={search.clone ?? null} scope={effectiveScope} pick={setScope} label={text('ui.agents.scopes')} />
      {failed !== null && <Failed message={failed} focus={false} />}
      {shown}
      <Load
        queryKey={[...triggersQueryKey(search.clone)]}
        request={() => client.GET('/api/triggers', { params: { query: cloneQuery(search.clone) } })}
      >
        {(data) => (
          <TriggersListBody
            data={data}
            flow={search.flow}
            clone={search.clone}
            scope={effectiveScope}
            client={client}
            setsOf={setsOf}
            onEdit={(row, sets) => editor.openEdit({ row, sets }, effectiveScope)}
            onDuplicate={(row) => editor.openDuplicate(row, effectiveScope)}
            onChanged={editor.refresh}
            onDeleted={tell}
          />
        )}
      </Load>
      <TriggerModal
        client={client}
        clone={search.clone}
        draft={editor.clone === search.clone ? editor.draft : null}
        base={editor.source?.row ?? null}
        hasClone={search.clone !== undefined}
        busy={editor.busy}
        error={editor.error}
        onChange={editor.setDraft}
        onScope={editor.switchScope}
        onClose={editor.close}
        onSave={() => void editor.submit(false)}
        onTry={() => void editor.submit(true)}
      />
    </Stack>
  );
};
