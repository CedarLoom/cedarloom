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
import { Switch } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { createContext, type ReactNode, use, useState } from 'react';
import type { Api } from './api.ts';
import { BackLink } from './back-link.tsx';
import { StatusBadge } from './badge.tsx';
import { CloneContext } from './config-clone.ts';
import { useFeatureSwitch } from './feature-notice.tsx';
import { type FeatureRow, featureGroups } from './feature-rows.ts';
import { focused, refusalText } from './load.tsx';
import { idPart, partTitle, SwitchAsk, type Titles, TitlesContext } from './feature-titles.tsx';
import { text } from './message.ts';
import { Overridden } from './overridden.tsx';
import { errorText, Refused, useRequest } from './request.ts';
import { OriginText } from './setting-origin.tsx';
import { isLooser, loosening } from './setting-rank.ts';
import { type Carried, RefusedLine, SavedLine, useCarry, useLastChange } from './said.tsx';
import { Section } from './section.tsx';
import { SaidHere, SettingLine, SettingLines, SettingParts } from './setting-line.tsx';
import type { Back } from './setting-rows.ts';
import { namedBy, SettingName } from './setting-name.tsx';
import { Effects } from './settings-form.tsx';
import { Share, useIsShared, useStanding } from './share-row.tsx';
import { holdsFrom, saveSetting, useFocusBack, useSettingChange, whileHeld } from './setting-change.tsx';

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
  /** What applies without the scope's switch. */
  inherited: JsonValue | undefined;
  name: string;
  words: (on: boolean) => string;
}

const switchedBy = (
  client: Api,
  { feature, key, effects }: FeatureRow & { key: string },
  scope: ConfigScope,
  inherited: JsonValue | undefined,
): Switched => ({
  client,
  feature,
  settingKey: key,
  effects,
  scope,
  inherited,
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

// The switch as the question before it names it, and what it is once its scope no longer sets it.
const askedAs = ({ settingKey, name, effects, inherited }: Switched) => ({
  path: settingKey.split('.'),
  effects,
  name,
  applies: inherited,
});

// The change of a switch from `before` to `after`, null for no switch in its scope, where it is looser; else null.
const askedOf = (switched: Switched, before: Held, after: boolean | null) => {
  const { path, effects, applies = null } = askedAs(switched);
  const [from, to] = [before ?? applies, after ?? applies];
  const loosens = loosening({ path, effects }, from, to);
  return loosens && { from, to, loosens };
};

// The change of a switch as the next page says it, null for one that took another back.
const carriedOf = (
  switched: Switched,
  { undone, before, after = null, findings }: Made,
  { writeOver }: ReturnType<typeof useSwitchWrite>,
): Carried | null => {
  if (undone) return null;
  const { settingKey, scope, name, words } = switched;
  const asked = before === undefined ? null : askedOf(switched, after, before);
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
              asked &&
              ((send, cancel) => (
                <SwitchAsk field={askedAs(switched)} scope={scope} asked={asked} confirm={send} cancel={cancel} />
              )),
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

/** The scope the switches write, whose own values read as set here; owner names no organization here. */
const ScopeContext = createContext<ConfigScope>('user');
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
  share?: ReactNode;
  /** The link that takes the switch out of the scope. */
  back?: ReactNode;
  question?: ReactNode;
  children: ReactNode;
};
// Whether a feature uses a model, and what it affects.
const Badges = ({
  settingKey,
  model,
  effects,
}: Pick<FeatureRow, 'model' | 'effects'> & { settingKey: string | null }): ReactNode => (
  <>
    {model && (
      <StatusBadge kind="feature" status="model">
        {text('ui.settings.model')}
      </StatusBadge>
    )}
    <Effects path={settingKey?.split('.') ?? []} effects={effects} />
  </>
);

const RowInfo = ({
  id,
  reasonId,
  title,
  settingKey,
  row,
  description,
  refusal,
  looser = false,
  share,
  back,
  question,
  children,
}: InfoProps): ReactNode => {
  const scope = use(ScopeContext);
  const standing = useStanding(settingKey === null ? [] : [settingKey]);
  const isOwn = useIsShared(settingKey) || row.source === scope;
  return (
    <SettingParts
      name={
        <SettingName id={id} title={title} settingKey={settingKey}>
          <Badges {...row} settingKey={settingKey} />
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
            <OriginText from={isOwn ? 'here' : (row.source ?? 'default')} looser={looser} standing={standing} />
            <Overridden settingKey={settingKey} />
          </>
        )
      }
      share={share}
      back={back}
      question={question}
    >
      {children}
    </SettingParts>
  );
};

// What gives the user's own switch in a project to the team; `refusal` is why cedarloom.json cannot hold it.
const ShareSwitch = ({
  name,
  settingKey,
  held,
  refusal,
}: {
  name: string;
  settingKey: string;
  held: Held;
  refusal: (on: boolean) => Refusal | null;
}): ReactNode => {
  const why = typeof held === 'boolean' ? refusal(held) : null;
  const isOneWay = why?.params['reason'] === 'on_only' || why?.params['reason'] === 'off_only';
  const bar = isOneWay ? 'looser' : 'never';
  return (
    <Share
      name={name}
      value={typeof held === 'boolean' ? text('ui.project.switch', { on: String(held) }) : ''}
      items={[{ key: settingKey, inherited: undefined, bar: why === null ? null : bar }]}
    />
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
// first where that is looser; Undo shows only while the change is the page's last one.
const useSwitchBack = ({ switched, changed, isLast, held }: SwitchChange, made: (change: Made) => void) => {
  const { write } = useSwitchWrite(switched);
  const { before, moved } = undoOf(changed, held);
  const field = { ...askedAs(switched), value: held ?? undefined, hidden: false };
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
    question: change.asked !== null && (
      <SwitchAsk
        field={field}
        scope={switched.scope}
        asked={change.asked}
        confirm={change.confirm}
        cancel={change.cancel}
      />
    ),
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

// In the line under the title, the error of a failed switch or its undoing, or that the last one made is, with Undo.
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
  const { field, asked, cancelled, saving, undo, moved } = back;
  const failed = error ?? saving.error;
  if (busy || asked !== null || saving.sending) return null;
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

// Drives one feature row's toggle, the question before a looser one, and the switch request.
interface ToggleProps {
  client: Api;
  row: FeatureRow;
  scope: ConfigScope;
  held: Held;
  /** Whether the scope holds a switch that can go. */
  back: boolean;
  made: (change: Made) => void;
  failed: (error: unknown) => never;
  switched: Switched;
}
const useRowToggle = ({ client, row, scope, held, back, made, failed, switched }: ToggleProps) => {
  const [asked, setAsked] = useState<ReturnType<typeof askedOf>>(null);
  const run = useFeatureSwitch(client);
  const { write } = useSwitchWrite(switched);
  const switching = useRequest(async ({ on, confirmed }: { on: boolean; confirmed: boolean }) => {
    // Switched back to what applies without the scope's switch, the switch is removed.
    const removes = back && on === switched.inherited;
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
  const keepFocus = useFocusBack(asked !== null || switching.sending);

  const send = async (on: boolean, confirmed: boolean): Promise<void> => {
    setAsked(null);
    await switching.send({ on, confirmed });
  };

  const toggle = (): void => {
    keepFocus(document.activeElement);
    const looser = askedOf(switched, row.on, !row.on);
    if (looser === null) {
      void send(!row.on, false);
      return;
    }
    switching.reset();
    setAsked(looser);
  };

  return {
    asks: asked !== null,
    question: asked !== null && (
      <SwitchAsk
        field={askedAs(switched)}
        scope={scope}
        asked={asked}
        confirm={() => void send(!row.on, true)}
        cancel={() => setAsked(null)}
      />
    ),
    sending: switching.sending,
    error: switching.error,
    reset: switching.reset,
    toggle,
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
    inherited: undefined,
    name: part.key,
    words: (on) => text('ui.feature.part-on', { key: part.key, on: String(on) }),
  };
  const { isLast, changed, made, failed } = useMade(switched);
  const run = useFeatureSwitch(client);
  const held = heldOf(part);
  const [asked, setAsked] = useState<ReturnType<typeof askedOf>>(null);
  const switching = useRequest(async () => {
    const { findings } = await run(feature, scope, !part.on, part.key).catch(failed);
    made({ findings, focus: false, undone: false, before: held, after: !part.on });
  });
  const back = useSwitchBack({ switched, changed, isLast, held }, (undone) => {
    switching.reset();
    made(undone);
  });
  const keepFocus = useFocusBack(switching.sending || asked !== null);
  const toggle = (): void => {
    keepFocus(document.activeElement);
    back.reset();
    switching.reset();
    const looser = askedOf(switched, part.on, !part.on);
    if (looser === null) void switching.send();
    else setAsked(looser);
  };
  const question =
    asked === null ? (
      back.question
    ) : (
      <SwitchAsk
        field={askedAs(switched)}
        scope={scope}
        asked={asked}
        confirm={() => {
          setAsked(null);
          void switching.send();
        }}
        cancel={() => setAsked(null)}
      />
    );
  return { changed, isLast, switching, back, busy: switching.sending || asked !== null, question, toggle };
};

// One part of a feature, indented under it, with a Switch.
type PartProps = {
  client: Api;
  feature: string;
  part: Part;
  states: FeatureStates;
  scope: ConfigScope;
  heldOf: HeldOf;
};
const PartItem = ({ client, feature, part, states, scope, heldOf }: PartProps): ReactNode => {
  const { changed, isLast, switching, back, busy, question, toggle } = usePartSwitch({
    client,
    feature,
    part,
    scope,
    heldOf,
  });
  const titles = use(TitlesContext);
  const refusal = partRefusal(states, { feature, part: part.key, scope, on: !part.on });
  const id = `setting-${part.key.replaceAll('.', '-')}`;
  return (
    <div className="feature-part" role="group" aria-labelledby={namedBy(id)}>
      <SaidHere>
        <RowInfo
          id={id}
          reasonId={`${id}-reason`}
          title={partTitle(titles, part.key)}
          settingKey={part.key}
          row={{ model: part.model, effects: [], source: part.source }}
          description={text('ui.settings.part-description', { part: idPart(part.key) })}
          refusal={refusal}
          share={
            <ShareSwitch
              name={partTitle(titles, part.key) ?? part.key}
              settingKey={part.key}
              held={heldOf(part)}
              refusal={(on) => partRefusal(states, { feature, part: part.key, scope: 'project', on })}
            />
          }
          question={question}
        >
          <Switch
            checked={part.on}
            disabled={busy || back.asked !== null || back.saving.sending || refusal !== null}
            aria-labelledby={namedBy(id)}
            aria-describedby={refusal === null ? undefined : `${id}-reason`}
            onChange={toggle}
          />
        </RowInfo>
        <SwitchResult name={part.key} error={switching.error} busy={busy} changed={changed} isLast={isLast} back={back}>
          {text('ui.feature.part-on', { key: part.key, on: String(part.on) })}
        </SwitchResult>
      </SaidHere>
    </div>
  );
};

// The parts of a feature, each under the feature's row.
const Parts = ({ row, ...rest }: Omit<PartProps, 'feature' | 'part'> & { row: FeatureRow }): ReactNode =>
  row.parts.map((part) => <PartItem key={part.key} feature={row.feature} part={part} {...rest} />);

// The removal of the feature's switch from the scope, null for no switch there, after a question where that is looser. `made`
// runs once it is removed, as the link goes with it.
const useFeatureReset = (
  { client, switched, held }: Pick<ToggleProps, 'client' | 'switched' | 'held'>,
  made: () => void,
) => {
  const queries = useQueryClient();
  const clone = use(CloneContext);
  const { scope } = switched;
  const field = { ...askedAs(switched), scope, value: held ?? undefined, hidden: held === undefined };
  const { path } = field;
  const remove = (value: JsonValue) => saveSetting(client, queries, { path, scope, value, feature: true }, clone);
  const change = useSettingChange(
    field,
    (value, over) => whileHeld(client, { path, scope, clone }, over, () => remove(value)),
    made,
  );
  const { asked, confirm, cancel } = change;
  return {
    ...change,
    question: asked !== null && (
      <SwitchAsk field={field} scope={scope} asked={asked} confirm={confirm} cancel={cancel} />
    ),
  };
};

const featureTitle = (titles: Titles, { feature, key }: FeatureRow): string =>
  titles.get(`features.${feature}`) ?? titles.get(key ?? '') ?? feature;

// What a feature is, and its switch where it switches itself.
const RowMain = ({
  id,
  row,
  refusal = null,
  busy = false,
  toggle,
  share,
  back,
  question,
  looser = false,
}: {
  id: string;
  row: FeatureRow;
  refusal?: ReturnType<typeof scopeRefusal>;
  busy?: boolean;
  toggle?: () => void;
  share?: ReactNode;
  back?: ReactNode;
  question?: ReactNode;
  looser?: boolean;
}): ReactNode => {
  const reasonId = `${id}-reason`;
  const titles = use(TitlesContext);
  return (
    <RowInfo
      id={id}
      reasonId={reasonId}
      title={featureTitle(titles, row)}
      settingKey={row.key}
      row={row}
      description={text('ui.settings.description', { feature: row.feature })}
      refusal={refusal}
      share={share}
      back={back}
      question={question}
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

// The three changes of a feature's switch, one at a time: by the switch, by Undo and by the link back; and the question of the one that asks.
const useSwitchedFeature = ({ client, row, states, scope, back, heldOf }: SwitchedProps) => {
  const { feature } = row;
  const inherited = back === null ? states.features[feature]?.default : back.value;
  const switched = switchedBy(client, row, scope, inherited);
  const { isLast, changed, made, failed } = useMade(switched);
  const held = heldOf(row);
  const toggling = useRowToggle({ client, row, scope, held, back: back !== null, made, failed, switched });
  // A change by the link back or Undo also ends an older refusal of the switch.
  const ended = (one: Made): void => {
    toggling.reset();
    made(one);
  };
  const last = useSwitchBack({ switched, changed, isLast, held }, ended);
  const reset = useFeatureReset({ client, switched, held }, () => {
    last.reset();
    ended({ findings: [], focus: true, undone: false, before: held, after: null });
  });
  const busy = [toggling, last.saving, reset.saving].some(({ sending }) => sending);
  const question = toggling.question || last.question || reset.question;
  return {
    switched,
    changed,
    isLast,
    last,
    question,
    busy: busy || Boolean(question),
    error: toggling.error ?? reset.saving.error,
    // The link comes back with the focus after its question.
    linkFocus: reset.cancelled,
    toggle: () => {
      last.reset();
      reset.reset();
      toggling.toggle();
    },
    reset: () => {
      toggling.reset();
      reset.start(null);
    },
  };
};

// The row of a feature that switches itself: its switch, the link back and the outcome of the last change.
const SwitchedFeature = (props: SwitchedProps): ReactNode => {
  const { row, states, scope, back, heldOf } = props;
  const { feature, key, on } = row;
  const { switched, changed, isLast, last, question, busy, error, linkFocus, toggle, reset } =
    useSwitchedFeature(props);
  return (
    <>
      <RowMain
        id={`setting-${feature}`}
        row={row}
        refusal={scopeRefusal(states, feature, scope, !on)}
        busy={busy}
        toggle={toggle}
        share={
          <ShareSwitch
            name={featureTitle(use(TitlesContext), row)}
            settingKey={key}
            held={heldOf(row)}
            refusal={(value) => scopeRefusal(states, feature, 'project', value)}
          />
        }
        back={
          back !== null && (
            <BackLink
              ref={linkFocus ? focused : undefined}
              name={feature}
              back={back}
              disabled={busy}
              onClick={reset}
            />
          )
        }
        question={question}
        looser={back !== null && isLooser(key.split('.'), back.value, on)}
      />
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

/** The features by area with a switch each, which writes to `scope`; `backOf` gives what applies without the switch of one that `scope` sets, else null, and `heldOf` what `scope` holds of a switch, null for nothing, undefined where the page cannot tell, which leaves out Undo. */
export const FeatureGroups = ({
  client,
  states,
  read,
  scope,
  backOf,
  heldOf,
}: {
  client: Api;
  states: FeatureStates;
  /** The settings read, whose schema titles the features; without it each is headed by its name or key. */
  read: SettingsRead | null;
  scope: ConfigScope;
  backOf: (row: FeatureRow) => Back | null;
  heldOf: HeldOf;
}): ReactNode => {
  const titles = titlesOf(read);
  const sections = featureGroups(states.features).map(({ area, rows }) => (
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
export const heldByUser: HeldOf = ({ on, source }) => {
  if (source === null) return null;
  return source === 'user' ? on : undefined;
};
