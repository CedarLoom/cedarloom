import './features.css';
import {
  type ConfigScope,
  type FeatureStates,
  type FeatureSwitched,
  partRefusal,
  type Refusal,
  scopeRefusal,
  settingFields,
  type SettingsRead,
} from '@cedarloom/core';
import { Box, Code, Paper, Stack, Switch, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { createContext, type ReactNode, use, useEffect, useRef, useState } from 'react';
import type { Api } from './api.ts';
import { BackLink } from './back-link.tsx';
import { StatusBadge } from './badge.tsx';
import { CloneContext } from './config-clone.ts';
import { ConfirmBox } from './confirm-box.tsx';
import { useFeatureSwitch } from './feature-notice.tsx';
import { type FeatureRow, featureGroups, needsSecurityConfirm } from './feature-rows.ts';
import { WithFindings } from './findings.tsx';
import { Failed, focused } from './load.tsx';
import { text } from './message.ts';
import { Overridden } from './overridden.tsx';
import { useRequest } from './request.ts';
import { Section } from './section.tsx';
import { type Back, matches } from './setting-rows.ts';
import { namedBy, SettingName } from './setting-name.tsx';
import { SettingSearch } from './setting-search.tsx';
import { Ask, saveSetting, useSettingChange } from './settings-form.tsx';
import { SavedLine, useLastChange } from './undo.tsx';

type Findings = FeatureSwitched['findings'];
// What the scope holds of a switch, null for nothing, undefined where the page cannot tell.
type Held = boolean | null | undefined;
type HeldOf = (row: { key: string; on: boolean; source: ConfigScope | null }) => Held;
// A change made: its findings, whether the focus moves to its line, whether Undo made it, and what the scope held before
// and after it.
type Made = { findings: Findings; focus: boolean; undone: boolean; before: Held; after?: Held };
// The last change made and its count, to refocus on repeat changes.
type Changed = Made & { count: number };

// The last change made of the switch `key`, whether it is the page's last one, and `made`, which says one is.
const useMade = (key: string) => {
  const { isLast, mark } = useLastChange();
  const [changed, setChanged] = useState<Changed | null>(null);
  const made = (one: Made): void => {
    mark({ path: key.split('.') });
    setChanged((now) => ({ ...one, count: (now?.count ?? 0) + 1 }));
  };
  return { isLast, changed, made };
};

// Inline confirmation before turning off a feature marked as affecting security.
const SecurityConfirm = ({
  feature,
  configKey,
  scope,
  sending,
  confirm,
  cancel,
}: {
  feature: string;
  configKey: string;
  scope: ConfigScope;
  sending: boolean;
  confirm: () => void;
  cancel: () => void;
}): ReactNode => (
  <ConfirmBox
    label={text('ui.settings.ask.label')}
    prompt={text('ui.settings.confirm-off', { feature, scope })}
    sending={sending}
    confirmLabel={text('ui.settings.confirm-off-action', { feature })}
    onConfirm={confirm}
    onCancel={cancel}
  >
    <Code fz="xs">{`cedarloom config set --scope ${scope} ${configKey} false`}</Code>
  </ConfirmBox>
);

// The title of each setting by its key, which names a feature and its parts.
type Titles = ReadonlyMap<string, string | undefined>;
const TitlesContext = createContext<Titles>(new Map());

// Left column of a feature row: title and key, optional model/effect badges, config source only when set, description and scope note.
type InfoProps = {
  id: string;
  reasonId: string;
  title: string | undefined;
  settingKey: string | null;
  row: Pick<FeatureRow, 'model' | 'effects' | 'source'>;
  description: string;
  refusal: Refusal | null;
};
const RowInfo = ({ id, reasonId, title, settingKey, row, description, refusal }: InfoProps): ReactNode => (
  <div className="feature-row-info">
    <SettingName id={id} title={title} settingKey={settingKey}>
      {row.model && (
        <StatusBadge kind="feature" status="model">
          {text('ui.settings.model')}
        </StatusBadge>
      )}
      {row.effects.map((effect) => (
        <StatusBadge key={effect} kind="feature" status={effect}>
          {text('ui.settings.effect', { effect })}
        </StatusBadge>
      ))}
      {row.source !== null && (
        <Text component="span" size="xs" c="dimmed">
          {text('ui.settings.source', { layer: row.source })}
        </Text>
      )}
    </SettingName>
    <Text size="sm" c="dimmed" mt={2}>
      {description}
    </Text>
    {refusal !== null && (
      <Text size="xs" c="dimmed" mt={4} id={reasonId}>
        {text(refusal.code, refusal.params)}
      </Text>
    )}
  </div>
);

// A switch and the last change made of it.
interface SwitchChange {
  client: Api;
  feature: string;
  part?: string;
  settingKey: string;
  effects: FeatureRow['effects'];
  scope: ConfigScope;
  changed: Changed | null;
  isLast: boolean;
  /** What the scope holds of the switch now. */
  held: Held;
}

// What the last change of a switch can be taken back to while the scope holds `held`, or why it cannot once the switch
// changed since. Until the read after the change arrives, the scope still holds what was before.
const undoOf = (changed: Changed | null, held: Held) => {
  const before = changed?.undone === false ? changed.before : undefined;
  if (before === undefined || held === undefined || held === changed?.after || held === before)
    return { before, moved: null };
  return {
    before: undefined,
    moved: { removed: String(held === null), value: text('ui.project.switch', { on: String(held) }) },
  };
};

// Takes the last change of a switch back: writes what the scope held before, or removes the switch where it held none. Asks
// first as that change by hand does; Undo shows only while the change is the page's last one.
const useSwitchBack = (
  { client, feature, part, settingKey, effects, scope, changed, isLast, held }: SwitchChange,
  made: (change: Made) => void,
) => {
  const queries = useQueryClient();
  const clone = use(CloneContext);
  const run = useFeatureSwitch(client);
  const { before, moved } = undoOf(changed, held);
  const asks = before === null || (before === false && needsSecurityConfirm({ effects }, false));
  const field = {
    path: settingKey.split('.'),
    effects: asks ? effects : [],
    value: before ?? undefined,
    hidden: false,
  };
  const change = useSettingChange(
    field,
    async (value) => {
      const failed =
        value === null
          ? await saveSetting(client, queries, { path: field.path, scope, value, feature: true }, clone)
          : null;
      if (failed !== null) return failed;
      const { findings } = value === null ? { findings: [] } : await run(feature, scope, value === true, part);
      made({ findings, focus: true, undone: true, before: undefined });
      return null;
    },
    () => undefined,
  );
  return {
    ...change,
    field,
    scope,
    moved: isLast ? moved : null,
    undo: isLast && before !== undefined ? () => change.start(before) : null,
  };
};

// The line of the last change made, or why its Undo is gone.
const lineOf = (
  name: string,
  { undone }: Changed,
  moved: ReturnType<typeof useSwitchBack>['moved'],
  made: ReactNode,
): ReactNode => {
  if (moved !== null) return text('ui.settings.undo-changed', { key: name, ...moved });
  return undone ? text('ui.settings.undone', { key: name }) : made;
};

// The question before a switch is undone, else the error of a failed switch or its undoing and the line that says the last one made is, with Undo.
const SwitchResult = ({
  name,
  error,
  busy,
  changed,
  back,
  children,
}: {
  name: string;
  error: string | null;
  busy: boolean;
  changed: Changed | null;
  back: ReturnType<typeof useSwitchBack>;
  children: ReactNode;
}): ReactNode => {
  const { field, scope, asked, confirm, cancel, cancelled, saving, undo, moved } = back;
  const failed = error ?? saving.error;
  if (asked !== null)
    return (
      <Box mt="xs">
        <Ask field={field} scope={scope} value={asked.value} send={confirm} cancel={cancel} />
      </Box>
    );
  if (busy || saving.sending) return null;
  const alert = failed !== null && (
    <Box mt="xs">
      <Failed message={failed} focus />
    </Box>
  );
  if (changed === null) return alert;
  return (
    <>
      {alert}
      <Box mt="xs">
        <WithFindings findings={changed.findings}>
          {/* The focus moves here where the button that had it is gone. */}
          <SavedLine
            key={changed.count}
            name={name}
            undo={undo}
            focus={failed === null && (changed.focus || cancelled)}
          >
            {lineOf(name, changed, moved, children)}
          </SavedLine>
        </WithFindings>
      </Box>
    </>
  );
};

// Drives one feature row's toggle, security confirmation, and switch request.
interface ToggleProps {
  client: Api;
  row: FeatureRow;
  scope: ConfigScope;
  held: Held;
  made: (change: Made) => void;
}
const useRowToggle = ({ client, row, scope, held, made }: ToggleProps) => {
  const [confirming, setConfirming] = useState(false);
  const switchRef = useRef<HTMLInputElement>(null);
  const refocus = useRef(false);
  const run = useFeatureSwitch(client);
  const switching = useRequest(async ({ on, confirmed }: { on: boolean; confirmed: boolean }) => {
    const { findings } = await run(row.feature, scope, on);
    made({ findings, focus: confirmed, undone: false, before: held, after: on });
  });

  // Focus the switch after React commits `disabled={false}` when cancelling confirmation.
  useEffect(() => {
    if (!confirming && refocus.current) {
      refocus.current = false;
      switchRef.current?.focus();
    }
  }, [confirming]);

  const send = async (on: boolean, confirmed: boolean): Promise<void> => {
    await switching.send({ on, confirmed });
    setConfirming(false);
  };

  const toggle = (): void => {
    if (needsSecurityConfirm(row, !row.on)) {
      switching.reset();
      setConfirming(true);
      return;
    }
    void send(!row.on, false);
  };

  const cancel = (): void => {
    refocus.current = true;
    setConfirming(false);
  };

  return {
    confirming,
    sending: switching.sending,
    error: switching.error,
    reset: switching.reset,
    switchRef,
    toggle,
    confirm: () => void send(false, true),
    cancel,
  };
};

type Part = FeatureRow['parts'][number];

// The switch of a part, and its change.
const usePartSwitch = ({ client, feature, part, scope, heldOf }: Omit<PartProps, 'states'>) => {
  const { isLast, changed, made } = useMade(part.key);
  const run = useFeatureSwitch(client);
  const held = heldOf(part);
  const switching = useRequest(async () => {
    const { findings } = await run(feature, scope, !part.on, part.key);
    made({ findings, focus: false, undone: false, before: held, after: !part.on });
  });
  const change = { client, feature, part: part.key, settingKey: part.key, effects: [], scope, changed, isLast, held };
  const back = useSwitchBack(change, (undone) => {
    switching.reset();
    made(undone);
  });
  const toggle = (): void => {
    back.reset();
    void switching.send();
  };
  return { changed, switching, back, toggle };
};

// One part of a feature, indented under it, with a Switch. No part affects security, so none asks first.
type PartProps = {
  client: Api;
  feature: string;
  part: Part;
  states: FeatureStates;
  scope: ConfigScope;
  heldOf: HeldOf;
};
const PartItem = ({ client, feature, part, states, scope, heldOf }: PartProps): ReactNode => {
  const { changed, switching, back, toggle } = usePartSwitch({ client, feature, part, scope, heldOf });
  const titles = use(TitlesContext);
  const refusal = partRefusal(states, { feature, part: part.key, scope, on: !part.on });
  const id = `setting-${part.key.replaceAll('.', '-')}`;
  return (
    <div className="feature-part" role="group" aria-labelledby={namedBy(id)}>
      <div className="feature-row-main">
        <RowInfo
          id={id}
          reasonId={`${id}-reason`}
          title={titles.get(part.key)}
          settingKey={part.key}
          row={{ model: part.model, effects: [], source: part.source }}
          description={text('ui.settings.part-description', { part: part.key.replace(/[^A-Za-z0-9]/g, '_') })}
          refusal={refusal}
        />
        <div className="feature-row-control">
          <Switch
            checked={part.on}
            disabled={switching.sending || back.saving.sending || refusal !== null}
            aria-labelledby={namedBy(id)}
            aria-describedby={refusal === null ? undefined : `${id}-reason`}
            onChange={toggle}
          />
        </div>
      </div>
      <Overridden settingKey={part.key} />
      <SwitchResult name={part.key} error={switching.error} busy={switching.sending} changed={changed} back={back}>
        {text('ui.feature.part-on', { key: part.key, on: String(part.on) })}
      </SwitchResult>
    </div>
  );
};

// The parts of a feature, each under the feature's row.
const Parts = ({ row, ...rest }: Omit<PartProps, 'feature' | 'part'> & { row: FeatureRow }): ReactNode =>
  row.parts.map((part) => <PartItem key={part.key} feature={row.feature} part={part} {...rest} />);

// The link that removes the feature's switch from the scope, after a confirmation where it affects security or merging.
const FeatureReset = ({
  client,
  row: { feature, effects },
  settingKey,
  scope,
  back,
  made,
}: {
  client: Api;
  row: FeatureRow;
  settingKey: string;
  scope: ConfigScope;
  back: Back;
  /** Runs once the switch is removed, as the link goes with it. */
  made: () => void;
}): ReactNode => {
  const queries = useQueryClient();
  const clone = use(CloneContext);
  const field = { path: settingKey.split('.'), effects, value: undefined, hidden: false };
  const { saving, asked, cancelled, start, confirm, cancel } = useSettingChange(
    field,
    (value) => saveSetting(client, queries, { path: field.path, scope, value, feature: true }, clone),
    made,
  );
  return (
    <Stack gap="xs" align="flex-start" mt="xs">
      {asked === null ? (
        <BackLink
          ref={cancelled ? focused : undefined}
          name={feature}
          back={back}
          disabled={saving.sending}
          onClick={() => start(null)}
        />
      ) : (
        <Ask field={field} scope={scope} value={null} send={confirm} cancel={cancel} />
      )}
      {saving.error !== null && <Failed message={saving.error} focus />}
    </Stack>
  );
};

// What a feature is on the left, its switch on the right where it switches itself.
const RowMain = ({
  id,
  row,
  refusal = null,
  busy = false,
  switchRef,
  toggle,
}: {
  id: string;
  row: FeatureRow;
  refusal?: ReturnType<typeof scopeRefusal>;
  busy?: boolean;
} & Partial<Pick<ReturnType<typeof useRowToggle>, 'switchRef' | 'toggle'>>): ReactNode => {
  const reasonId = `${id}-reason`;
  const titles = use(TitlesContext);
  return (
    <div className="feature-row-main">
      <RowInfo
        id={id}
        reasonId={reasonId}
        title={titles.get(`features.${row.feature}`) ?? titles.get(row.key ?? '') ?? row.feature}
        settingKey={row.key}
        row={row}
        description={text('ui.settings.description', { feature: row.feature })}
        refusal={refusal}
      />
      {row.key !== null && (
        <div className="feature-row-control">
          <Switch
            ref={switchRef}
            checked={row.on}
            disabled={busy || refusal !== null}
            aria-labelledby={namedBy(id)}
            aria-describedby={refusal === null ? undefined : reasonId}
            onChange={toggle}
          />
        </div>
      )}
    </div>
  );
};

// One compact feature row, with the inline confirmation, status or error below.
type ItemProps = {
  client: Api;
  row: FeatureRow;
  states: FeatureStates;
  scope: ConfigScope;
  /** What applies without the scope's switch; null where it holds none. */
  back: Back | null;
  heldOf: HeldOf;
};
type SwitchedProps = Omit<ItemProps, 'row'> & { row: FeatureRow & { key: string } };

// The row of a feature that switches itself: its switch, the link back and the outcome of the last change.
const SwitchedFeature = ({ client, row, states, scope, back, heldOf }: SwitchedProps): ReactNode => {
  const { feature, key, effects, on } = row;
  const { isLast, changed, made } = useMade(key);
  const held = heldOf(row);
  const toggling = useRowToggle({ client, row, scope, held, made });
  const { switchRef, toggle, confirming, sending, error, confirm, cancel } = toggling;
  // A change by the link back or Undo also ends an older refusal of the switch.
  const other = (one: Made): void => {
    toggling.reset();
    last.reset();
    made(one);
  };
  const last = useSwitchBack({ client, feature, settingKey: key, effects, scope, changed, isLast, held }, (undone) => {
    toggling.reset();
    made(undone);
  });
  const busy = sending || confirming;
  const start = (): void => {
    last.reset();
    toggle();
  };
  return (
    <>
      <RowMain
        id={`setting-${feature}`}
        row={row}
        refusal={scopeRefusal(states, feature, scope, !on)}
        busy={busy || last.saving.sending || last.asked !== null}
        switchRef={switchRef}
        toggle={start}
      />
      {on && confirming && <SecurityConfirm {...{ feature, scope, sending, confirm, cancel }} configKey={key} />}
      <SwitchResult name={feature} error={error} busy={busy} changed={changed} back={last}>
        {text('ui.feature.on', { feature, on: String(on) })}
      </SwitchResult>
      <Overridden settingKey={key} />
      {back !== null && (
        <FeatureReset
          // Anew after each change, which ends its refusal.
          key={changed?.count}
          client={client}
          row={row}
          settingKey={key}
          scope={scope}
          back={back}
          made={() => other({ findings: [], focus: true, undone: false, before: held, after: null })}
        />
      )}
    </>
  );
};

const FeatureItem = ({ row, ...rest }: ItemProps): ReactNode => {
  const id = `setting-${row.feature}`;
  const { key } = row;
  return (
    <div className="feature-row" role="group" aria-labelledby={namedBy(id)}>
      {key === null ? <RowMain id={id} row={row} /> : <SwitchedFeature row={{ ...row, key }} {...rest} />}
      <Parts {...rest} row={row} />
    </div>
  );
};

// Settings lists no switch under `features`, so those titles come from the schema.
const titlesOf = (read: SettingsRead | null): Titles => {
  if (read === null) return new Map();
  return new Map([
    ...settingFields(read, 'user').map(({ path, node }) => [path.join('.'), node.title] as const),
    ...Object.entries(read.schema.properties?.['features']?.properties ?? {}).map(
      ([name, { title }]) => [`features.${name}`, title] as const,
    ),
  ]);
};

// Whether a feature's name, or the key or title of its switch or of a part, holds the search.
const holds = (query: string, { feature, key, parts }: FeatureRow, titles: Titles): boolean =>
  matches(
    query,
    feature,
    key ?? '',
    titles.get(`features.${feature}`),
    titles.get(key ?? ''),
    ...parts.flatMap((part) => [part.key, titles.get(part.key)]),
  );

/** The features by area with a switch each, which writes to `scope`; `backOf` gives what applies without the switch of one that `scope` sets, else null, and `heldOf` what `scope` holds of a switch, null for nothing, undefined where the page cannot tell, which leaves out Undo. */
export const FeatureGroups = ({
  client,
  states,
  read,
  scope,
  backOf,
  heldOf,
  query = '',
}: {
  client: Api;
  states: FeatureStates;
  /** The settings read, whose schema titles the features; without it each is headed by its name or key. */
  read: SettingsRead | null;
  scope: ConfigScope;
  backOf: (row: FeatureRow) => Back | null;
  heldOf: HeldOf;
  /** Only the features whose name, title, key or part holds it show. */
  query?: string;
}): ReactNode => {
  const titles = titlesOf(read);
  const groups = featureGroups(states.features)
    .map(({ area, rows }) => ({ area, rows: rows.filter((row) => holds(query, row, titles)) }))
    .filter(({ rows }) => rows.length > 0);
  if (groups.length === 0) return <Text c="dimmed">{text('ui.settings.no-matches')}</Text>;
  const sections = groups.map(({ area, rows }) => (
    <Section key={area} title={text('ui.settings.area', { area })}>
      <Paper withBorder radius="md" p={0}>
        {rows.map((row) => (
          <FeatureItem
            key={`${scope}:${row.feature}`}
            client={client}
            row={row}
            states={states}
            scope={scope}
            back={backOf(row)}
            heldOf={heldOf}
          />
        ))}
      </Paper>
    </Section>
  ));
  return <TitlesContext value={titles}>{sections}</TitlesContext>;
};

// What the user config holds of a switch, which the page cannot tell where another config decides it.
const heldByUser: HeldOf = ({ on, source }) => {
  if (source === null) return null;
  return source === 'user' ? on : undefined;
};

/**
 * The Settings Features tab: compact rows with Switch toggles and one-line descriptions grouped by area, writing changes
 * through `cedarloom config set` to the user config and asking for confirmation before turning off security-affecting
 * features. `field` starts the search.
 */
export const Features = ({
  client,
  states,
  read,
  field,
}: {
  client: Api;
  states: FeatureStates;
  read: SettingsRead | null;
  field: string | undefined;
}): ReactNode => {
  const [query, setQuery] = useState(field ?? '');
  return (
    <Stack gap="lg">
      <Text>{text('ui.settings.intro', { file: states.user })}</Text>
      <SettingSearch query={query} search={setQuery} />
      <FeatureGroups
        client={client}
        states={states}
        read={read}
        scope="user"
        backOf={({ feature, source }) =>
          source === 'user' ? { origin: 'default', value: states.features[feature]?.default } : null
        }
        heldOf={heldByUser}
        query={query}
      />
    </Stack>
  );
};
