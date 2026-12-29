import './features.css';
import {
  type ConfigScope,
  type FeatureStates,
  type FeatureSwitched,
  type JsonValue,
  partRefusal,
  type Refusal,
  scopeRefusal,
  settingFields,
  type SettingsRead,
} from '@cedarloom/core';
import { Code, Stack, Switch, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { createContext, type ReactNode, use, useState } from 'react';
import type { Api } from './api.ts';
import { BackLink } from './back-link.tsx';
import { StatusBadge } from './badge.tsx';
import { CloneContext } from './config-clone.ts';
import { Question } from './question.tsx';
import { useFeatureSwitch } from './feature-notice.tsx';
import { type FeatureRow, featureGroups, needsSecurityConfirm } from './feature-rows.ts';
import { focused, refusalText } from './load.tsx';
import { text } from './message.ts';
import { Overridden } from './overridden.tsx';
import { errorText, Refused, useRequest } from './request.ts';
import { OriginText } from './setting-origin.tsx';
import { isLooser } from './setting-rank.ts';
import { type Carried, RefusedLine, SavedLine, useCarry, useLastChange } from './said.tsx';
import { Section } from './section.tsx';
import { SettingLine, SettingLines, SettingParts } from './setting-line.tsx';
import { type Back, matches } from './setting-rows.ts';
import { namedBy, SettingName } from './setting-name.tsx';
import { SettingSearch } from './setting-search.tsx';
import { Ask, holdsFrom, saveSetting, useFocusBack, useSettingChange, whileHeld } from './setting-change.tsx';

type Findings = FeatureSwitched['findings'];
// What the scope holds of a switch, null for nothing, undefined where the page cannot tell.
type Held = boolean | null | undefined;
type HeldOf = (row: { key: string; on: boolean; source: ConfigScope | null }) => Held;
// A change made: its findings, whether the focus moves to its line, whether Undo made it, and what the scope held before
// and after it.
type Made = { findings: Findings; focus: boolean; undone: boolean; before: Held; after?: Held };
// The last change made and its count, to refocus on repeat changes.
type Changed = Made & { count: number };

// A switch: the feature or the part of one it is, what the lines about it call it, and `words`, which say that it is on or off.
interface Switched {
  client: Api;
  feature: string;
  part?: string;
  settingKey: string;
  effects: FeatureRow['effects'];
  scope: ConfigScope;
  name: string;
  words: (on: boolean) => string;
}

const switchedBy = (
  client: Api,
  { feature, key, effects }: FeatureRow & { key: string },
  scope: ConfigScope,
): Switched => ({
  client,
  feature,
  settingKey: key,
  effects,
  scope,
  name: feature,
  words: (on) => text('ui.feature.on', { feature, on: String(on) }),
});

// How a switch gets what its scope held before: on or off, or, with null, out of the scope.
const useSwitchWrite = ({ client, feature, part, settingKey, scope }: Switched) => {
  const queries = useQueryClient();
  const clone = use(CloneContext);
  const run = useFeatureSwitch(client);
  const path = settingKey.split('.');
  const write = async (value: boolean | null): Promise<{ refused: string | null; findings: Findings }> =>
    value === null
      ? { refused: await saveSetting(client, queries, { path, scope, value, feature: true }, clone), findings: [] }
      : { refused: null, findings: (await run(feature, scope, value, part)).findings };
  return {
    write,
    // As an Undo on another page, which no longer follows the switch.
    writeOver: (value: boolean | null, over: boolean | null): Promise<string | null> =>
      whileHeld(client, { path, scope, clone }, over, async () => (await write(value)).refused),
  };
};

// Whether Undo of a switch to what its scope held before asks first, as that change by hand does.
const undoAsks = (before: boolean | null, effects: FeatureRow['effects']): boolean =>
  before === null || (!before && needsSecurityConfirm({ effects }, false));

// The change of a switch as the next page says it, null for one that took another back.
const carriedOf = (
  { settingKey, effects, scope, name, words }: Switched,
  { undone, before, after = null, findings }: Made,
  { writeOver }: ReturnType<typeof useSwitchWrite>,
): Carried | null => {
  if (undone) return null;
  const path = settingKey.split('.');
  const said = after === null ? text('ui.settings.saved', { key: settingKey, scope, removed: 'true' }) : words(after);
  return {
    name,
    words: `${said} ${holdsFrom(path)}`,
    findings,
    undo:
      before === undefined
        ? null
        : {
            run: () => writeOver(before, after),
            ask:
              undoAsks(before, effects) && effects.length > 0
                ? (send, cancel) => (
                    <Ask field={{ path, effects }} scope={scope} value={before} send={send} cancel={cancel} />
                  )
                : null,
          },
  };
};

// The last change made of a switch, whether it is the page's last one, `made`, which says one is, and `failed`, which says
// why one was not. A page that is left hands either to the next.
const useMade = (switched: Switched) => {
  const { isLast, mark } = useLastChange();
  const [changed, setChanged] = useState<Changed | null>(null);
  const write = useSwitchWrite(switched);
  const carry = useCarry(changed !== null && isLast ? carriedOf(switched, changed, write) : null);
  const made = (one: Made): void => {
    mark({ path: switched.settingKey.split('.') });
    const next = carriedOf(switched, one, write);
    if (next !== null) carry(next);
    setChanged((now) => ({ ...one, count: (now?.count ?? 0) + 1 }));
  };
  const failed = (error: unknown): never => {
    const why = error instanceof Error ? errorText(error) : refusalText(undefined);
    carry({ name: switched.name, words: `${switched.name}: ${why}`, failed: true, undo: null });
    throw error;
  };
  return { isLast, changed, made, failed };
};

// The question, in the side column, before turning off a feature marked as affecting security.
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
  <Question
    label={text('ui.settings.ask.label')}
    prompt={text('ui.settings.confirm-off', { feature, scope })}
    sending={sending}
    confirmLabel={text('ui.settings.confirm-off-action', { feature })}
    onConfirm={confirm}
    onCancel={cancel}
  >
    <Code fz="xs">{`cedarloom config set --scope ${scope} ${configKey} false`}</Code>
  </Question>
);

// The title of each setting by its key, which names a feature and its parts.
type Titles = ReadonlyMap<string, string | undefined>;
const TitlesContext = createContext<Titles>(new Map());
/** The scope the switches write, whose own values read as set here; owner names no organization here. */
const ScopeContext = createContext<ConfigScope>('user');
const idPart = (key: string): string => key.replace(/[^A-Za-z0-9]/g, '_');
// The schema has no title for a trigger, which is a key of flow.triggers.
const partTitle = (titles: Titles, key: string): string =>
  titles.get(key) ?? text('ui.settings.part-title', { part: idPart(key) });

// One row of the tab: the title and key with model and effect badges, what it does and why the scope cannot switch it, its switch, and where its value comes from.
type InfoProps = {
  id: string;
  reasonId: string;
  title: string | undefined;
  settingKey: string | null;
  row: Pick<FeatureRow, 'model' | 'effects' | 'source'>;
  description: string;
  refusal: Refusal | null;
  /** Whether the scope's own switch is riskier than the inherited one. */
  looser?: boolean;
  /** The link that takes the switch out of the scope. */
  back?: ReactNode;
  children: ReactNode;
};
const RowInfo = ({
  id,
  reasonId,
  title,
  settingKey,
  row,
  description,
  refusal,
  looser = false,
  back,
  children,
}: InfoProps): ReactNode => {
  const scope = use(ScopeContext);
  return (
    <SettingParts
      name={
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
        </SettingName>
      }
      about={
        <>
          {description}
          {refusal !== null && <div id={reasonId}>{text(refusal.code, refusal.params)}</div>}
        </>
      }
      state={
        settingKey !== null && (
          <>
            <OriginText from={row.source === scope ? 'here' : (row.source ?? 'default')} looser={looser} />
            <Overridden settingKey={settingKey} />
          </>
        )
      }
      back={back}
    >
      {children}
    </SettingParts>
  );
};

// A switch and the last change made of it.
interface SwitchChange {
  switched: Switched;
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
const useSwitchBack = ({ switched, changed, isLast, held }: SwitchChange, made: (change: Made) => void) => {
  const { settingKey, effects, scope, name } = switched;
  const { write } = useSwitchWrite(switched);
  const { before, moved } = undoOf(changed, held);
  const asks = before !== undefined && undoAsks(before, effects);
  const field = {
    path: settingKey.split('.'),
    effects: asks ? effects : [],
    value: before ?? undefined,
    hidden: false,
    name,
  };
  const change = useSettingChange(
    field,
    async (value) => {
      const { refused, findings } = await write(typeof value === 'boolean' ? value : null);
      if (refused !== null) return refused;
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
  made: string,
): string => {
  if (moved !== null) return text('ui.settings.undo-changed', { key: name, ...moved });
  return undone ? text('ui.settings.undone', { key: name }) : made;
};

// The question before a switch is undone, else, in the line under the title, the error of a failed switch or its undoing, or that the last one made is, with Undo.
const SwitchResult = ({
  name,
  error,
  busy,
  changed,
  isLast,
  back,
  children,
}: {
  name: string;
  error: string | null;
  busy: boolean;
  changed: Changed | null;
  isLast: boolean;
  back: ReturnType<typeof useSwitchBack>;
  children: string;
}): ReactNode => {
  const { field, scope, asked, confirm, cancel, cancelled, saving, undo, moved } = back;
  const failed = error ?? saving.error;
  if (asked !== null) return <Ask field={field} scope={scope} value={asked.value} send={confirm} cancel={cancel} />;
  if (busy || saving.sending) return null;
  return (
    <>
      {changed !== null && isLast && (
        // The focus moves here where the button that had it is gone.
        <SavedLine
          key={changed.count}
          name={name}
          undo={undo}
          findings={changed.findings}
          focus={failed === null && (changed.focus || cancelled)}
        >
          {lineOf(name, changed, moved, `${children} ${holdsFrom(field.path)}`)}
        </SavedLine>
      )}
      {failed !== null && <RefusedLine message={failed} focus />}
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
  failed: (error: unknown) => never;
  /** What applies without the scope's switch: switched back to it, the switch is removed. */
  inherited: JsonValue | undefined;
  switched: Switched;
}
const useRowToggle = ({ client, row, scope, held, made, failed, inherited, switched }: ToggleProps) => {
  const [confirming, setConfirming] = useState(false);
  const run = useFeatureSwitch(client);
  const { write } = useSwitchWrite(switched);
  const switching = useRequest(async ({ on, confirmed }: { on: boolean; confirmed: boolean }) => {
    const removes = on === inherited;
    const { findings } = removes
      ? await write(null)
          .then((answer) => {
            if (answer.refused !== null) throw new Refused(answer.refused);
            return answer;
          })
          .catch(failed)
      : await run(row.feature, scope, on).catch(failed);
    made({ findings, focus: confirmed, undone: false, before: held, after: removes ? null : on });
  });
  const keepFocus = useFocusBack(confirming || switching.sending);

  const send = async (on: boolean, confirmed: boolean): Promise<void> => {
    await switching.send({ on, confirmed });
    setConfirming(false);
  };

  const toggle = (): void => {
    keepFocus(document.activeElement);
    if (needsSecurityConfirm(row, !row.on)) {
      switching.reset();
      setConfirming(true);
      return;
    }
    void send(!row.on, false);
  };

  return {
    confirming,
    sending: switching.sending,
    error: switching.error,
    reset: switching.reset,
    toggle,
    confirm: () => void send(false, true),
    cancel: () => setConfirming(false),
  };
};

type Part = FeatureRow['parts'][number];

// The switch of a part, and its change.
const usePartSwitch = ({ client, feature, part, scope, heldOf }: Omit<PartProps, 'states'>) => {
  const switched: Switched = {
    client,
    feature,
    part: part.key,
    settingKey: part.key,
    effects: [],
    scope,
    name: part.key,
    words: (on) => text('ui.feature.part-on', { key: part.key, on: String(on) }),
  };
  const { isLast, changed, made, failed } = useMade(switched);
  const run = useFeatureSwitch(client);
  const held = heldOf(part);
  const switching = useRequest(async () => {
    const { findings } = await run(feature, scope, !part.on, part.key).catch(failed);
    made({ findings, focus: false, undone: false, before: held, after: !part.on });
  });
  const back = useSwitchBack({ switched, changed, isLast, held }, (undone) => {
    switching.reset();
    made(undone);
  });
  const keepFocus = useFocusBack(switching.sending);
  const toggle = (): void => {
    keepFocus(document.activeElement);
    back.reset();
    void switching.send();
  };
  return { changed, isLast, switching, back, toggle };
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
  const { changed, isLast, switching, back, toggle } = usePartSwitch({ client, feature, part, scope, heldOf });
  const titles = use(TitlesContext);
  const refusal = partRefusal(states, { feature, part: part.key, scope, on: !part.on });
  const id = `setting-${part.key.replaceAll('.', '-')}`;
  return (
    <div className="feature-part" role="group" aria-labelledby={namedBy(id)}>
      <RowInfo
        id={id}
        reasonId={`${id}-reason`}
        title={partTitle(titles, part.key)}
        settingKey={part.key}
        row={{ model: part.model, effects: [], source: part.source }}
        description={text('ui.settings.part-description', { part: idPart(part.key) })}
        refusal={refusal}
      >
        <Switch
          checked={part.on}
          disabled={switching.sending || back.saving.sending || refusal !== null}
          aria-labelledby={namedBy(id)}
          aria-describedby={refusal === null ? undefined : `${id}-reason`}
          onChange={toggle}
        />
      </RowInfo>
      <SwitchResult
        name={part.key}
        error={switching.error}
        busy={switching.sending}
        changed={changed}
        isLast={isLast}
        back={back}
      >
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
  held,
  back,
  made,
}: {
  client: Api;
  row: FeatureRow;
  settingKey: string;
  scope: ConfigScope;
  held: Held;
  back: Back;
  /** Runs once the switch is removed, as the link goes with it. */
  made: () => void;
}): ReactNode => {
  const queries = useQueryClient();
  const clone = use(CloneContext);
  const field = { path: settingKey.split('.'), scope, effects, value: held ?? undefined, hidden: held === undefined };
  const { saving, asked, cancelled, start, confirm, cancel } = useSettingChange(
    field,
    (value, over) =>
      whileHeld(client, { path: field.path, scope, clone }, over, () =>
        saveSetting(client, queries, { path: field.path, scope, value, feature: true }, clone),
      ),
    made,
  );
  return (
    <>
      <BackLink
        ref={cancelled ? focused : undefined}
        name={feature}
        back={back}
        disabled={saving.sending || asked !== null}
        onClick={() => start(null)}
      />
      {asked !== null && <Ask field={field} scope={scope} value={null} send={confirm} cancel={cancel} />}
      {saving.error !== null && <RefusedLine message={saving.error} focus />}
    </>
  );
};

// What a feature is, and its switch where it switches itself.
const RowMain = ({
  id,
  row,
  refusal = null,
  busy = false,
  toggle,
  back,
  looser = false,
}: {
  id: string;
  row: FeatureRow;
  refusal?: ReturnType<typeof scopeRefusal>;
  busy?: boolean;
  toggle?: () => void;
  back?: ReactNode;
  looser?: boolean;
}): ReactNode => {
  const reasonId = `${id}-reason`;
  const titles = use(TitlesContext);
  return (
    <RowInfo
      id={id}
      reasonId={reasonId}
      title={titles.get(`features.${row.feature}`) ?? titles.get(row.key ?? '') ?? row.feature}
      settingKey={row.key}
      row={row}
      description={text('ui.settings.description', { feature: row.feature })}
      refusal={refusal}
      back={back}
      looser={looser}
    >
      {row.key !== null && (
        <Switch
          checked={row.on}
          disabled={busy || refusal !== null}
          aria-labelledby={namedBy(id)}
          aria-describedby={refusal === null ? undefined : reasonId}
          onChange={toggle}
        />
      )}
    </RowInfo>
  );
};

// One feature's row.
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
  const { feature, key, on } = row;
  const switched = switchedBy(client, row, scope);
  const { isLast, changed, made, failed } = useMade(switched);
  const held = heldOf(row);
  const toggling = useRowToggle({ client, row, scope, held, made, failed, inherited: back?.value, switched });
  const { toggle, confirming, sending, error, confirm, cancel } = toggling;
  // A change by the link back or Undo also ends an older refusal of the switch.
  const ended = (one: Made): void => {
    toggling.reset();
    made(one);
  };
  const last = useSwitchBack({ switched, changed, isLast, held }, ended);
  const busy = sending || confirming;
  const reset = back !== null && (
    <FeatureReset
      // Anew after each change, which ends its refusal.
      key={changed?.count}
      client={client}
      row={row}
      settingKey={key}
      scope={scope}
      held={held}
      back={back}
      made={() => {
        last.reset();
        ended({ findings: [], focus: true, undone: false, before: held, after: null });
      }}
    />
  );
  return (
    <>
      <RowMain
        id={`setting-${feature}`}
        row={row}
        refusal={scopeRefusal(states, feature, scope, !on)}
        busy={busy || last.saving.sending || last.asked !== null}
        toggle={() => {
          last.reset();
          toggle();
        }}
        back={reset}
        looser={back !== null && isLooser(key, back.value, on)}
      />
      {on && confirming && <SecurityConfirm {...{ feature, scope, sending, confirm, cancel }} configKey={key} />}
      <SwitchResult name={feature} error={error} busy={busy} changed={changed} isLast={isLast} back={last}>
        {switched.words(on)}
      </SwitchResult>
    </>
  );
};

const FeatureItem = ({ row, ...rest }: ItemProps): ReactNode => {
  const id = `setting-${row.feature}`;
  const { key } = row;
  return (
    <SettingLine headedBy={namedBy(id)}>
      {key === null ? <RowMain id={id} row={row} /> : <SwitchedFeature row={{ ...row, key }} {...rest} />}
      <Parts {...rest} row={row} />
    </SettingLine>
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
    ...parts.flatMap((part) => [part.key, partTitle(titles, part.key)]),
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
      <SettingLines>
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
      </SettingLines>
    </Section>
  ));
  return (
    <ScopeContext value={scope}>
      <TitlesContext value={titles}>{sections}</TitlesContext>
    </ScopeContext>
  );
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
      <Text style={{ overflowWrap: 'anywhere' }}>{text('ui.settings.intro', { file: states.user })}</Text>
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
