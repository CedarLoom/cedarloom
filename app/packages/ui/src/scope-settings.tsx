import {
  type AgentSetup,
  type ChoiceRisk,
  type ConfigScope,
  type FeatureStates,
  type JsonValue,
  sameSaved,
  type SettingField,
  type SettingsRead,
} from '@cedarloom/core';
import { Anchor, Button, Code, Group, Stack, Text } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { type ReactNode, use, useEffect, useId, useRef, useState } from 'react';
import { RoleCards } from './agents.tsx';
import type { Api } from './api.ts';
import { PlaceActions, usePlaceActions } from './autonomy-actions.tsx';
import { LevelCount } from './autonomy-replay.tsx';
import { BranchRules, useHostRule } from './branch-rules.tsx';
import { BackLink, settingText } from './back-link.tsx';
import { CloneContext } from './config-clone.ts';
import type { FeatureRow } from './feature-rows.ts';
import { FeatureGroups } from './features.tsx';
import { text } from './message.ts';
import { type Gate, gateKey, stepOf } from './review-cells.ts';
import { type GatePlace, RareSteps, ReviewSteps } from './review-steps.tsx';
import { type Back, backFrom, type Place, type SettingRow, valueAt } from './setting-rows.ts';
import { holdsEntries, type settingWrite, settingWrites } from './setting-map.ts';
import { JumpContext } from './setting-jump.ts';
import { namedBy, SettingName } from './setting-name.tsx';
import { SettingLine, SettingLines, SettingParts } from './setting-line.tsx';
import { OriginText, SavedSecret, TurnedOff } from './setting-origin.tsx';
import { isLooser } from './setting-rank.ts';
import { Ask, inOrder, Outcome, type Save, whileHeld } from './setting-change.tsx';
import {
  Effects,
  initialDraft,
  isActions,
  isWide,
  SavingControl,
  setCommand,
  TriggersLink,
  useSettingEdit,
} from './settings-form.tsx';
import { RareRows } from './settings-frame.tsx';
import { settingIn, type Topic, topicOf } from './settings-topics.ts';
import { withoutFile } from './share.ts';
import { Share, useStanding } from './share-row.tsx';

/** Makes the write of a row's setting, null to remove it, at the place; its refusal, or null once made. */
export type SaveRow = (row: SettingRow, write: ReturnType<typeof settingWrite>) => Promise<string | null>;

// A setting's value, one with parts of its own as its config writes it; nothing where none applies.
const Value = ({ name, value }: { name: string; value: JsonValue | undefined }): ReactNode => {
  if (value === undefined) return null;
  const shown = settingText(name, value);
  return (
    <Text component="div" size="sm" fw={500}>
      {shown.startsWith('{') || shown.startsWith('[') ? <Code>{shown}</Code> : shown}
    </Text>
  );
};

// The kinds of control that hold several items, which are often changed one by one.
const ITEMS: ReadonlySet<string> = new Set(['list', 'map', 'table']);

const kindOf = (field: SettingField) => initialDraft(field).kind;

// The control starts from the place's own value, else from a single value in effect; items start empty, as most add to the other layers'.
const startOf = (field: SettingField, { value }: SettingRow): SettingField => {
  const kind = kindOf(field);
  const taken = field.value === undefined && !ITEMS.has(kind) && kind !== 'none' ? value : field.value;
  return { ...field, value: taken };
};

interface PanelProps {
  client: Api;
  read: SettingsRead;
  /** The path of the entry whose settings show; null without one. */
  entry: readonly string[] | null;
  owner: string;
  place: Place;
  save: SaveRow;
  /** The repository whose settings show, whose decisions a question counts; none for an organization. */
  repo?: string | undefined;
}

/** What a row shows of its setting: the control, the way back, and what stands below. */
interface Parts {
  control: ReactNode;
  back?: ReactNode;
  question?: ReactNode;
  below?: ReactNode;
}

interface ChangesProps extends Omit<PanelProps, 'owner'> {
  row: SettingRow;
  field: SettingField;
  headedBy: string;
  children: (parts: Parts) => ReactNode;
}

// Whether the actions are open, and the times they closed.
const useOpen = () => {
  const [open, setOpen] = useState(false);
  const [refocus, setRefocus] = useState(0);
  const close = (): void => {
    setOpen(false);
    setRefocus((now) => now + 1);
  };
  return { open, setOpen, refocus, close };
};

// The actions in force and the button that opens their rows, which takes the focus back as they close.
const Opener = ({
  row,
  open,
  busy,
  refocus,
  toggle,
}: {
  row: SettingRow;
  open: boolean;
  busy: boolean;
  /** Counts the times the rows closed, each of which moves the focus here unless it is elsewhere. */
  refocus: number;
  toggle: () => void;
}): ReactNode => {
  const change = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (refocus > 0 && document.activeElement === document.body) change.current?.focus();
  }, [refocus]);
  return (
    <Group justify="space-between" gap="xs">
      <Value name={row.id} value={row.value} />
      <Button
        ref={change}
        size="compact-sm"
        variant="default"
        aria-expanded={open}
        aria-label={text('ui.project.change', { name: row.id })}
        disabled={busy}
        onClick={toggle}
      >
        {text('ui.project.change', { name: 'none' })}
      </Button>
    </Group>
  );
};

// Where a row is set, as a `cedarloom config set` names it: in the entry of the user config, or at the place.
const commandOf = ({ row, field, entry, place }: Pick<ChangesProps, 'row' | 'field' | 'entry' | 'place'>): string =>
  row.entry === null
    ? setCommand(place, field.path.join('.'))
    : setCommand('user', [...(entry ?? []), ...field.path].join('.'));

// The actions of an owners or repos entry and the link back, with their table below the row.
const ActionsChanges = ({ client, row, field, read, entry, save, repo, children }: ChangesProps): ReactNode => {
  const { open, setOpen, refocus, close } = useOpen();
  const at = entry ?? [];
  const of = { kind: 'entry', path: at } as const;
  const place = { field, user: read.values.user, of, repo, open };
  const { change, asked, question } = usePlaceActions(client, place, {
    clone: use(CloneContext),
    heldIn: ({ user }) => valueAt(user, [...at, ...field.path]),
    write: (_over, value) => save(row, { path: field.path, value }),
  });
  const toggle = (): void => setOpen((now) => !now);
  return children({
    control: <Opener row={row} open={open} busy={change.busy} refocus={refocus} toggle={toggle} />,
    back: field.value !== undefined && (
      <BackLink name={row.id} back={row.back} disabled={change.busy} onClick={() => change.start(null)} />
    ),
    question,
    below: open && (
      <Stack gap="xs">
        <PlaceActions read={read} field={field} of={of} keyName={row.id} change={change} asked={asked} />
        <Group gap="xs">
          <Button size="xs" variant="default" disabled={change.busy} onClick={close}>
            {text('ui.settings.close')}
          </Button>
        </Group>
      </Stack>
    ),
  });
};

// Saves a row's setting, in its entry of the user config or at the place.
const saveOf =
  ({
    client,
    clone,
    row,
    field,
    read,
    entry,
    place,
    save,
  }: Omit<ChangesProps, 'headedBy' | 'children' | 'repo'> & { clone: string | undefined }): Save =>
  (value, over) =>
    whileHeld(
      client,
      row.entry === null
        ? { path: field.path, scope: place, clone }
        : { path: [...(entry ?? []), ...field.path], scope: 'user', clone },
      over,
      () =>
        inOrder(settingWrites(read, place, { ...field, value: over ?? field.value }, value), (one) => save(row, one)),
    );

// What a control does not show: the items other layers add, a value another layer narrows, or what a switch that is off
// stands for.
const InForce = ({
  row,
  kind,
  shown,
}: {
  row: SettingRow;
  kind: ReturnType<typeof kindOf>;
  shown: JsonValue | undefined;
}): ReactNode =>
  (!sameSaved(shown, row.value) || (kind === 'offOr' && typeof row.value !== 'number')) && (
    <Value name={row.id} value={row.value} />
  );

// The control of a setting the place can hold, which saves by itself, the link back and the question before a change.
const Changes = ({
  client,
  row,
  field,
  read,
  entry,
  place,
  save,
  repo,
  headedBy,
  children,
}: ChangesProps): ReactNode => {
  const clone = use(CloneContext);
  const several = holdsEntries(field) || ITEMS.has(kindOf(field));
  const start = startOf(field, row);
  const changing = {
    ...field,
    scope: place,
    inherited: several || field.hidden ? undefined : row.back.value,
    title: row.title,
    levels: valueAt(read.values.user, ['autonomy', 'levels']),
  };
  const { control, ...change } = useSettingEdit(
    changing,
    start,
    saveOf({ client, clone, row, field, read, entry, place, save }),
  );
  const { asked, confirm, cancel } = change;
  const { description: _said, ...node } = control.field.node;
  return children({
    control: (
      <>
        <SavingControl
          {...control}
          field={{ ...control.field, node, headedBy, command: commandOf({ row, field, entry, place }) }}
        />
        <InForce row={row} kind={kindOf(field)} shown={start.value} />
      </>
    ),
    back: field.value !== undefined && !holdsEntries(field) && (
      <BackLink name={row.id} back={row.back} disabled={control.disabled} onClick={() => change.start(null)} />
    ),
    question: asked !== null && (
      <Ask field={changing} scope={place} asked={asked} confirm={confirm} cancel={cancel}>
        {repo !== undefined && <LevelCount client={client} path={field.path} level={asked.to} repo={repo} />}
      </Ask>
    ),
    below: asked === null && <Outcome change={change} field={field} scope={place} />,
  });
};

// Where the value of a row comes from, what turns it off, and what the local copy sets in its place.
const RowState = ({ row, owner, read }: Pick<PanelProps, 'owner' | 'read'> & { row: SettingRow }): ReactNode => {
  const { id, field, origin, back, copy, limit } = row;
  // The organization's tighter limit counts over what is set here.
  const own = limit === undefined && field !== null && (field.value !== undefined || field.hidden);
  const standing = useStanding([id]);
  return (
    <>
      <OriginText
        from={own ? 'here' : origin}
        owner={owner}
        standing={standing}
        looser={own && isLooser(field.path, back.value, field.value, valueAt(read.values.user, ['autonomy', 'levels']))}
      />
      {limit !== undefined && (
        <Text size="xs" c="dimmed">
          {text('ui.settings.owner-limit', { owner, value: limit })}
        </Text>
      )}
      {field?.hidden === true && <SavedSecret />}
      <TurnedOff settingKey={id} read={read} held={(key) => read.inEffect[key]} />
      {copy !== undefined && (
        <Text size="xs" c="dimmed">
          {text('ui.project.copy', { value: settingText(id, copy) })}
        </Text>
      )}
    </>
  );
};

// What gives the user's own value of a row to the team.
const ShareRow = ({
  row: { id, title, back, entry },
  field,
  read,
}: Pick<PanelProps, 'read'> & { row: SettingRow; field: SettingField }): ReactNode => (
  <Share
    name={title ?? id}
    value={field.value === undefined ? '' : settingText(id, field.value)}
    items={[
      {
        key: id,
        inherited: entry === null ? withoutFile(read, field.path, field.node.default) : back.value,
        effects: field.effects,
      },
    ]}
  />
);

// One setting: its title and key, its description, its control with the value in force, where that comes from and the way back.
const Row = ({ row, owner, ...panel }: PanelProps & { row: SettingRow }): ReactNode => {
  const { id, title, field, value, description } = row;
  const { read } = panel;
  const nameId = useId();
  const beside = useHostRule(id);
  const current = use(JumpContext) === id;
  const shown = ({ control, back, question, below }: Parts): ReactNode => (
    <SettingLine label={id} current={current}>
      <SettingParts
        wide={field !== null && isWide(initialDraft(field))}
        name={
          <SettingName id={nameId} title={title} settingKey={id}>
            {field !== null && <Effects path={field.path} effects={field.effects} />}
          </SettingName>
        }
        about={description}
        beside={beside}
        state={<RowState row={row} owner={owner} read={read} />}
        share={field !== null && <ShareRow row={row} field={field} read={read} />}
        back={back}
        question={question}
      >
        {control}
      </SettingParts>
      {below}
    </SettingLine>
  );
  if (field === null)
    return shown({
      control: <Value name={id} value={value} />,
      below: (
        <Text size="xs" c="dimmed">
          {text('ui.project.elsewhere')}
        </Text>
      ),
    });
  const Edited = isActions(field) ? ActionsChanges : Changes;
  return (
    <Edited row={row} field={field} {...panel} headedBy={namedBy(nameId)}>
      {shown}
    </Edited>
  );
};

/** The reads of a clone that the models and the features need. */
export interface CloneReads {
  setup: AgentSetup;
  features: FeatureStates;
}

// What applies of a feature once `place` no longer switches it, null where it does not.
const featureBack =
  (read: SettingsRead, { features }: FeatureStates, place: Place) =>
  ({ key, feature }: FeatureRow): Back | null => {
    const path = key?.split('.') ?? [];
    return key === null || valueAt(read.values[place], path) === undefined
      ? null
      : backFrom(read, place, path, features[feature]?.default);
  };

// What `place` holds of a feature's switch, null for nothing: the features are read again before the settings after a switch.
const featureHeld =
  (read: SettingsRead, place: Place) =>
  ({ key, on, source }: { key: string; on: boolean; source: ConfigScope | null }): boolean | null => {
    const held = source === place ? on : valueAt(read.values[place], key.split('.'));
    return typeof held === 'boolean' ? held : null;
  };

const Lines = ({ rows, ...panel }: PanelProps & { rows: readonly SettingRow[] }): ReactNode =>
  rows.length > 0 && (
    <SettingLines>
      {rows.map((row) => (
        <Row key={`${panel.place} ${row.id}`} row={row} {...panel} />
      ))}
    </SettingLines>
  );

// The gates of a review among `rows`, as the place finds them.
const gatesIn = (rows: readonly SettingRow[]): Gate[] =>
  rows.flatMap(({ id, field, value = null, origin, back }) => {
    if (stepOf(id) === null) return [];
    return [{ key: gateKey(id), field, path: id.split('.'), inherited: back.value ?? null, inForce: value, origin }];
  });

// The steps around a review that `shown` names, the gate `review` alone folded away.
const Steps = ({
  shown,
  all,
  reviewed,
  forceOpen,
  ...panel
}: PanelProps & {
  shown: ReadonlySet<string>;
  /** Every row of the place. */
  all: readonly SettingRow[];
  reviewed: readonly ChoiceRisk[];
  forceOpen: boolean;
}): ReactNode => {
  const { client, read, place, owner, save } = panel;
  const at: GatePlace = {
    scope: place,
    clone: use(CloneContext),
    owner,
    save: async (write) => {
      const row = all.find(({ id }) => id === write.path.join('.'));
      return row === undefined ? null : save(row, write);
    },
    withoutFile: ({ path, field }) => withoutFile(read, path, field?.node.default),
  };
  const steps = { client, place: at, gates: gatesIn(all), shown, reviewed, from: null };
  return (
    <>
      <ReviewSteps
        {...steps}
        set={
          <Anchor size="sm" renderRoot={(props) => <Link {...settingIn('flow.default', undefined)} {...props} />}>
            {text('ui.settings.steps.set-for-all')}
          </Anchor>
        }
      />
      <RareSteps {...steps} forceOpen={forceOpen} />
    </>
  );
};

const isRule = ({ id }: SettingRow): boolean => id.startsWith('branchRules.');

// The rows of a topic, the branch rules in a table of their own.
const Ruled = ({
  rows,
  repos,
  ...panel
}: PanelProps & { rows: readonly SettingRow[]; repos: readonly string[] }): ReactNode => {
  const rules = rows.filter(isRule);
  return (
    <>
      <Lines rows={rows.filter((row) => !isRule(row))} {...panel} />
      {rules.length > 0 && (
        <BranchRules client={panel.client} repos={repos}>
          <Lines rows={rules} {...panel} />
        </BranchRules>
      )}
    </>
  );
};

/** The keys of the switches of the features of a clone and of their parts. */
export const switchKeys = (clone: CloneReads | null): string[] =>
  Object.values(clone?.features.features ?? {}).flatMap(({ key, parts }) =>
    (key === null ? [] : [key]).concat(parts.map((part) => part.key)),
  );

// The features `keeps` keeps, with only their switches and parts in `only` where given.
const featuresOf = (
  { features }: FeatureStates,
  keeps: (feature: string) => boolean,
  only: ReadonlySet<string> | undefined,
): FeatureStates['features'] => {
  const isOnly = (key: string | null): boolean => only === undefined || (key !== null && only.has(key));
  const kept: FeatureStates['features'] = {};
  for (const [feature, state] of Object.entries(features)) {
    const parts = state.parts.filter(({ key }) => isOnly(key));
    if (keeps(feature) && (isOnly(state.key) || parts.length > 0)) kept[feature] = { ...state, parts };
  }
  return kept;
};

// The features `keeps` keeps with a switch each, nothing where there is none.
const Switches = ({
  client,
  read,
  place,
  features,
  keeps,
  only,
}: Pick<PanelProps, 'client' | 'read' | 'place'> & {
  features: FeatureStates | undefined;
  keeps: (feature: string) => boolean;
  only: ReadonlySet<string> | undefined;
}): ReactNode => {
  if (features === undefined) return null;
  const kept = featuresOf(features, keeps, only);
  return (
    Object.keys(kept).length > 0 && (
      <FeatureGroups
        key={place}
        client={client}
        states={{ ...features, features: kept }}
        read={read}
        scope={place}
        backOf={featureBack(read, features, place)}
        heldOf={featureHeld(read, place)}
      />
    )
  );
};

// The rows of the topic but those of a feature's switch, which shows as one.
const rowsIn = (
  { rows, clone }: { rows: readonly SettingRow[]; clone: CloneReads | null },
  topic: Topic,
  only: ReadonlySet<string> | undefined,
): SettingRow[] => {
  const switches = new Set(switchKeys(clone));
  return rows.filter(
    ({ id }) =>
      topicOf(id)?.topic === topic && only?.has(id) !== false && !id.startsWith('features.') && !switches.has(id),
  );
};

// A topic's rarely needed switches and rows, folded.
const Rare = ({
  clone,
  features,
  rows,
  repos,
  switches,
  ...panel
}: PanelProps & {
  clone: CloneReads | null;
  /** The features of the topic that are folded. */
  features: readonly string[];
  rows: readonly SettingRow[];
  repos: readonly string[];
  switches: ReactNode;
}): ReactNode => (
  <RareRows
    keys={[
      ...rows.map(({ id }) => id),
      ...features.flatMap((feature) => [`features.${feature}`, clone?.features.features[feature]?.key ?? null]),
    ]}
    current={use(JumpContext)}
    startOpen={false}
    keptOpen={false}
  >
    <Ruled rows={rows} repos={repos} {...panel} />
    {switches}
  </RareRows>
);

// The models' rows of a clone, those in `only` where given.
const Roles = ({
  client,
  read,
  place,
  clone,
  only,
}: Pick<PanelProps, 'client' | 'read' | 'place'> & {
  clone: CloneReads | null;
  only: ReadonlySet<string> | undefined;
}): ReactNode => {
  const roles = only === undefined ? undefined : [...only].filter((key) => key.startsWith('models.'));
  return (
    clone !== null &&
    roles?.length !== 0 && <RoleCards client={client} setup={clone.setup} settings={read} scope={place} only={roles} />
  );
};

interface TopicProps extends PanelProps {
  /** Every row of the place. */
  rows: readonly SettingRow[];
  /** The models and features of the clone; null without one. */
  clone: CloneReads | null;
  repos: readonly string[];
  reviewed: readonly ChoiceRisk[];
  topic: Topic;
  /** The keys that show, those the place sets itself; all of the topic's without, the rarely needed ones folded. */
  only?: ReadonlySet<string>;
}

/** The settings of a topic for an organization or a project, each with its value, where that comes from, Change and the link back. */
export const ScopeTopic = ({ rows, clone, repos, reviewed, topic, only, ...panel }: TopicProps): ReactNode => {
  const { client, read, place } = panel;
  const jump = use(JumpContext);
  const isRare = (key: string): boolean => only === undefined && topicOf(key)?.rare === true;
  const listed = rowsIn({ rows, clone }, topic, only);
  const steps = new Set(listed.filter(({ id }) => stepOf(id) !== null).map(({ id }) => id));
  const lines = listed.filter(({ id }) => stepOf(id) === null);
  const rare = lines.filter(({ id }) => isRare(id));
  const inTopic = (feature: string): boolean => topicOf(`features.${feature}`)?.topic === topic;
  const switchRows = (folded: boolean): ReactNode => (
    <Switches
      client={client}
      read={read}
      place={place}
      features={clone?.features}
      keeps={(feature) => inTopic(feature) && isRare(`features.${feature}`) === folded}
      only={only}
    />
  );
  const rareFeatures = Object.keys(clone?.features.features ?? {}).filter(
    (feature) => inTopic(feature) && isRare(`features.${feature}`),
  );
  return (
    <Stack gap="md">
      {topic === 'models' && <Roles client={client} read={read} place={place} clone={clone} only={only} />}
      {steps.size > 0 && (
        <Steps
          {...panel}
          shown={steps}
          all={rows}
          reviewed={reviewed}
          forceOpen={only !== undefined || jump === 'flow.gates.review'}
        />
      )}
      <Ruled rows={lines.filter((row) => !rare.includes(row))} repos={repos} {...panel} />
      {switchRows(false)}
      <Rare clone={clone} features={rareFeatures} rows={rare} repos={repos} switches={switchRows(true)} {...panel} />
      {topic === 'review' && only === undefined && <TriggersLink />}
    </Stack>
  );
};
