import './triggers.css';
import { type ConfigScope, triggerOverride } from '@cedarloom/core';
import { Anchor, Box, Button, Code, Group, Paper, Stack, Switch, Text, Title } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { Choice } from './choice.tsx';
import { cloneQuery, configKey } from './config-clone.ts';
import { ConfirmBox } from './confirm-box.tsx';
import { dataOf, Failed, failureOf, Load, useAnswer } from './load.tsx';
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
  removeTrigger,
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
import type { TriggersSearch } from './view-search.ts';
import type { WatchedRepos } from './watched-repos.ts';

type Feedback = { tone: 'ok' | 'bad' | 'info'; message: string } | null;

// What a card shows for a call's result: the error of a failed one, else what `done` makes of its data.
const feedbackOf = <T,>(
  res: { ok: true; data: T } | { ok: false; error: string },
  done: (data: T) => Feedback,
): Feedback => (res.ok ? done(res.data) : { tone: 'bad', message: res.error });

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
}

const dryRunFeedback = (d: { wouldRun: boolean; readyChecks: number; reasons: string[] }): Feedback => ({
  tone: d.wouldRun ? 'ok' : 'info',
  message: d.wouldRun
    ? text('ui.triggers.test-ok', { checks: d.readyChecks })
    : text('ui.triggers.test-blocked', { reasons: d.reasons.join('; ') }),
});

const useCardActions = ({ client, clone, scope, row, onChanged }: CardProps) => {
  const [busy, setBusy] = useState<'toggle' | 'test' | 'run' | 'delete' | null>(null);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [confirming, setConfirming] = useState(false);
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
    setFeedback(feedbackOf(res, ({ runId }) => ({ tone: 'ok', message: text('ui.triggers.run-started', { runId }) })));
    if (res.ok) onChanged();
  };
  // Deletes the entry of the layer the card names; where a lower layer still sets the trigger, the card stays, naming that layer.
  // A default trigger no layer changed has none, and its card shows no Delete button.
  const runDelete = async (): Promise<void> => {
    if (row.layer === 'default') return;
    setBusy('delete');
    setFeedback(null);
    const res = await removeTrigger(client, clone, row.name, row.layer);
    setBusy(null);
    setConfirming(false);
    const { layer } = row;
    setFeedback(
      feedbackOf(res, () => ({ tone: 'ok', message: text('ui.triggers.deleted', { name: row.name, layer }) })),
    );
    if (res.ok) onChanged();
  };
  return { busy, feedback, confirming, setConfirming, runToggle, runDry, runNow, runDelete };
};

const CardTitle = ({ id, row }: { id: string; row: TriggerRow }): ReactNode => (
  <Group gap="xs" wrap="wrap">
    <Title order={3} size="h5" id={id}>
      <Code fz="inherit">{row.name}</Code>
    </Title>
    <StatusBadge kind="trigger" status={row.enabled ? 'on' : 'off'}>
      {text('ui.triggers.state', { state: row.enabled ? 'on' : 'off' })}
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

// Test and Run now, which need the clone the trigger runs in; Run now only where the CLI starts the trigger by hand.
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
        disabled={!hasClone || actions.busy !== null}
        loading={actions.busy === 'run'}
        onClick={() => void actions.runNow()}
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
  const canToggle = busy === null && !(scope === 'project' && !row.enabled) && (hasClone || scope === 'user');
  return (
    <Group gap="xs" wrap="wrap">
      <Switch
        aria-label={text('ui.triggers.toggle-aria', { name: row.name })}
        checked={row.enabled}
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
    disabled={actions.busy !== null || actions.confirming || !(hasClone || row.layer === 'user')}
    onClick={() => actions.setConfirming(true)}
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
  const eventText = row.at === null ? row.trigger : `${row.trigger} (${row.at})`;
  return (
    <div className="triggers-grid">
      <MetaField
        label={text('ui.triggers.field.state')}
        value={text('ui.triggers.state', { state: row.enabled ? 'on' : 'off' })}
        note={setBy(row.enabledLayer)}
      />
      <MetaField
        label={text('ui.triggers.field.flow')}
        value={<FlowLink row={row} clone={clone} />}
        note={flowMayDiffer(row) ? text('ui.triggers.flow-picked') : setBy(row.flowLayer)}
      />
      <MetaField label={text('ui.triggers.field.here', { scope })} value={sets === null ? '…' : setHere(sets[scope])} />
      <MetaField label={text('ui.triggers.field.event')} value={<Code fz="inherit">{eventText}</Code>} />
      {!row.builtin && <MetaField label={text('ui.triggers.field.step')} value={row.step ?? none} />}
      <MetaField label={text('ui.triggers.field.filter')} value={formatFilter(row.filter) ?? none} />
      <MetaField label={text('ui.triggers.field.active-hours')} value={row.activeHours ?? none} />
      <MetaField label={text('ui.triggers.field.window')} value={formatWindow(row.maxRunsPerWindow) ?? none} />
    </div>
  );
};

const TriggerCard = (props: CardProps): ReactNode => {
  const { clone, scope, row, sets, onEdit, onDuplicate } = props;
  const actions = useCardActions(props);
  const { feedback, confirming, setConfirming, runDelete, busy } = actions;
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
        {confirming && (
          <ConfirmBox
            label={text('ui.triggers.delete-label', { name: row.name })}
            prompt={text('ui.triggers.delete-prompt', { name: row.name, layer: row.layer })}
            sending={busy === 'delete'}
            confirmLabel={text('ui.triggers.action.delete')}
            onConfirm={() => void runDelete()}
            onCancel={() => setConfirming(false)}
          >
            {null}
          </ConfirmBox>
        )}
        {!row.supported && row.unsupportedReason !== null && (
          <Text size="xs" c="dimmed">
            {row.unsupportedReason}
          </Text>
        )}
        <div className="triggers-status" role="status">
          {feedback !== null && (
            <Text size="xs" c={feedback.tone === 'bad' ? 'red' : 'dimmed'}>
              {feedback.message}
            </Text>
          )}
        </div>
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

const useTriggerEditor = (client: Api, clone: string | undefined) => {
  const queries = useQueryClient();
  const [state, setState] = useState<EditorState>(EMPTY_EDITOR);
  const tokenRef = useRef(0);
  const cloneRef = useRef(clone);
  cloneRef.current = clone;
  const reset = () => {
    tokenRef.current += 1;
    setState(EMPTY_EDITOR);
  };
  useEffect(reset, [clone]);
  const refresh = () =>
    ['triggers', 'settings'].forEach((read) => void queries.invalidateQueries({ queryKey: [read] }));
  const submit = async (): Promise<void> => {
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
    const res = await saveTrigger(client, owner, prepared.name, prepared.body);
    if (tokenRef.current === token)
      setState((s) => (res.ok ? EMPTY_EDITOR : { ...s, busy: false, error: { field: 'form', message: res.error } }));
    if (res.ok) refresh();
  };
  const openWith = (initial: TriggerDraft, source: TriggerSource | null) => {
    tokenRef.current += 1;
    setState({ clone, draft: initial, source, byScope: { [initial.scope]: initial }, busy: false, error: null });
  };
  return {
    ...state,
    setDraft: (next: TriggerDraft) =>
      setState((s) => ({ ...s, draft: next, byScope: { ...s.byScope, [next.scope]: next } })),
    switchScope: (next: ConfigScope) => setState((s) => applyScope(s, next)),
    openNew: (flow: string | undefined, scope: ConfigScope) => openWith(emptyDraft(flow, scope), null),
    openEdit: (source: TriggerSource, scope: ConfigScope) =>
      openWith(draftFromRow(source.row, scope, source.sets), source),
    openDuplicate: (row: TriggerRow, scope: ConfigScope) => openWith(duplicateDraft(row, scope), null),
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
          <Anchor size="sm" pb={6} renderRoot={(linkProps) => <Link to="/flows" search={flowsBack} {...linkProps} />}>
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
  return { setsOf, failed: failureOf(answered) };
};

/** Declarative flow triggers view (`/triggers`), supporting `?flow=<id>` filtering and CRUD/test/run actions. */
export const TriggersView = ({ client, watched, search }: ViewProps): ReactNode => {
  const [scope, setScope] = useState<ConfigScope>('user');
  const effectiveScope: ConfigScope = search.clone === undefined ? 'user' : scope;
  const editor = useTriggerEditor(client, search.clone);
  // Asked for before the form opens, so the form shows its fields at once.
  useEvents({ client, clone: search.clone });
  const { setsOf, failed } = useSets(client, search.clone);
  return (
    <Stack gap="md">
      <TriggersToolbar watched={watched} search={search} onAdd={() => editor.openNew(search.flow, effectiveScope)} />
      <ScopePick repo={search.clone ?? null} scope={effectiveScope} pick={setScope} label={text('ui.agents.scopes')} />
      {failed !== null && <Failed message={failed} focus={false} />}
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
        onSave={() => void editor.submit()}
      />
    </Stack>
  );
};
