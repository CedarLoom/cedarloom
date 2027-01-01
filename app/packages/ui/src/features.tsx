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
import { focused } from './load.tsx';
import { idPart, partTitle, type Titles, TitlesContext } from './feature-titles.tsx';
import { text } from './message.ts';
import { Overridden } from './overridden.tsx';
import { OriginText } from './setting-origin.tsx';
import { isLooser } from './setting-rank.ts';
import { Section } from './section.tsx';
import { SaidHere, SettingLine, SettingLines, SettingParts } from './setting-line.tsx';
import type { Back } from './setting-rows.ts';
import { namedBy, SettingName } from './setting-name.tsx';
import { Effects } from './settings-form.tsx';
import { Share, useIsShared, useStanding } from './share-row.tsx';
import { Ask, Outcome, type Save, saveSetting, useFocusBack, useSettingChange, whileHeld } from './setting-change.tsx';

// What the scope holds of a switch, null for nothing, undefined where the page cannot tell.
type Held = boolean | null | undefined;
type HeldOf = (row: { key: string; on: boolean; source: ConfigScope | null }) => Held;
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

// Writes a switch: true and false switch it, null takes it out of the scope.
const useSwitchSave = ({ client, feature, part, settingKey, scope }: Switched): Save => {
  const queries = useQueryClient();
  const clone = use(CloneContext);
  const run = useFeatureSwitch(client);
  const path = settingKey.split('.');
  return async (value, over) => {
    let findings: FeatureSwitched['findings'] = [];
    const refused = await whileHeld(client, { path, scope, clone }, over, async () => {
      if (typeof value !== 'boolean')
        return saveSetting(client, queries, { path, scope, value: null, feature: true }, clone);
      ({ findings } = await run(feature, scope, value, part));
      return null;
    });
    return { refused, findings };
  };
};

// A switch and its changes, one at a time: by the switch, by Undo and by the link back; with the question of the one that
// asks and the outcome of the last one.
const useSwitch = (
  switched: Switched,
  /** What the scope holds of the switch, what is in force, and whether the scope holds a switch that can go. */
  { held, on, back }: { held: Held; on: boolean; back: boolean },
) => {
  const { settingKey: key, effects, scope, inherited, name, words } = switched;
  const save = useSwitchSave(switched);
  const titles = use(TitlesContext);
  const path = key.split('.');
  const field = {
    path,
    scope,
    effects,
    name,
    title: key.startsWith('flow.triggers.') ? partTitle(titles, key) : titles.get(key),
    value: held ?? undefined,
    hidden: false,
    unknown: held === undefined,
    // Switched back to what applies without the scope's switch, the switch is removed.
    inherited: back ? inherited : undefined,
    // Where the scope holds no known switch, what is in force is what a change replaces.
    applies: typeof held === 'boolean' ? inherited : on,
    words: (value: JsonValue) =>
      typeof value === 'boolean' ? words(value) : text('ui.settings.saved', { key, scope, removed: 'true' }),
  };
  const change = useSettingChange(field, save, () => undefined);
  const { asked, saving } = change;
  const busy = asked !== null || saving.sending;
  const keepFocus = useFocusBack(busy);
  return {
    change,
    busy,
    question: asked !== null && (
      <Ask field={field} scope={scope} asked={asked} confirm={change.confirm} cancel={change.cancel} />
    ),
    outcome: asked === null && (
      <Outcome change={change} field={{ path, name, words: () => words(on), controlStays: true }} scope={scope} />
    ),
    toggle: (): void => {
      keepFocus(document.activeElement);
      change.start(!on);
    },
  };
};

type Part = FeatureRow['parts'][number];

const switchedPart = (client: Api, feature: string, { key }: Part, scope: ConfigScope): Switched => ({
  client,
  feature,
  part: key,
  settingKey: key,
  effects: [],
  scope,
  inherited: undefined,
  name: key,
  words: (on) => text('ui.feature.part-on', { key, on: String(on) }),
});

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
  const { busy, question, outcome, toggle } = useSwitch(switchedPart(client, feature, part, scope), {
    held: heldOf(part),
    on: part.on,
    back: false,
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
            disabled={busy || refusal !== null}
            aria-labelledby={namedBy(id)}
            aria-describedby={refusal === null ? undefined : `${id}-reason`}
            onChange={toggle}
          />
        </RowInfo>
        {outcome}
      </SaidHere>
    </div>
  );
};

// The parts of a feature, each under the feature's row.
const Parts = ({ row, ...rest }: Omit<PartProps, 'feature' | 'part'> & { row: FeatureRow }): ReactNode =>
  row.parts.map((part) => <PartItem key={part.key} feature={row.feature} part={part} {...rest} />);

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

// The link that takes the switch out of the scope, which gets the focus back after its question.
const useLinkBack = ({ cancelled, undoCancelled, start }: ReturnType<typeof useSwitch>['change']) => {
  const [isOwn, setOwn] = useState(false);
  return {
    focus: isOwn && cancelled && !undoCancelled,
    remove: (): void => {
      setOwn(true);
      start(null, true);
    },
    forget: (): void => setOwn(false),
  };
};

// The row of a feature that switches itself: its switch, the link back and the outcome of the last change.
const SwitchedFeature = (props: SwitchedProps): ReactNode => {
  const { row, states, scope, back, heldOf } = props;
  const { feature, key, on } = row;
  const inherited = back === null ? states.features[feature]?.default : back.value;
  const { change, busy, question, outcome, toggle } = useSwitch(switchedBy(props.client, row, scope, inherited), {
    held: heldOf(row),
    on,
    back: back !== null,
  });
  const link = useLinkBack(change);
  return (
    <>
      <RowMain
        id={`setting-${feature}`}
        row={row}
        refusal={scopeRefusal(states, feature, scope, !on)}
        busy={busy}
        toggle={() => {
          link.forget();
          toggle();
        }}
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
              ref={link.focus ? focused : undefined}
              name={feature}
              back={back}
              disabled={busy}
              onClick={link.remove}
            />
          )
        }
        question={question}
        looser={back !== null && isLooser(key.split('.'), back.value, on)}
      />
      {outcome}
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
