import { Button, Group, Popover, Select, Stack, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useRef, useState } from 'react';
import type { Api } from './api.ts';
import { dataOf, Failed, failureOf, received, refusalText, useAnswer } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import {
  type Efforts,
  effortFits,
  type Grades,
  gradesOf,
  partsOf,
  scopeName,
  textsName,
  valueName,
} from './override-names.ts';

type Overrides = components['schemas']['ModelOverrides'];
type Override = Overrides['overrides'][string];

// Overrides change only by the owner's hand, here or in a terminal.
const REFRESH_MS = 60_000;

/** The overrides as last read, null until the first read; failure where the latest read failed. */
export interface OverridesRead {
  overrides: Overrides | null;
  failure: string | null;
}

/** The owner's model overrides by task, shared by every Model control. */
export const useModelOverrides = (client: Api): OverridesRead => {
  const { answered } = useAnswer(['models'], () => client.GET('/api/models'), REFRESH_MS);
  // A failed refetch keeps the last read, so a form with unsent picks stays mounted.
  const last = useRef<Overrides | null>(null);
  last.current = dataOf(answered) ?? last.current;
  return { overrides: last.current, failure: failureOf(answered) };
};

// The stored override of issue, ignoring case as the watcher matches it; null while the overrides are not read.
const overrideOf = ({ overrides }: OverridesRead, issue: string): Override | undefined | null =>
  overrides === null
    ? null
    : Object.entries(overrides.overrides).find(([key]) => key.toLowerCase() === issue.toLowerCase())?.[1];

// What the override line says: the stored texts and where they were set, the risk class's models, or that the read runs.
const lineOf = (override: Override | undefined | null, grades: Grades): string => {
  if (override === null) return text('ui.model.reading');
  return override === undefined
    ? text('ui.model.class')
    : text('ui.model.current', { texts: textsName(override.texts, grades), from: override.from });
};

/** The override line, one line in every state, or why the overrides were not read. */
const OverrideLine = ({
  read,
  override,
  grades = {},
}: {
  read: OverridesRead;
  override: Override | undefined | null;
  grades?: Grades;
}): ReactNode =>
  read.failure === null ? (
    <Text size="sm" c="dimmed" lineClamp={1}>
      {lineOf(override, grades)}
    </Text>
  ) : (
    <Failed message={read.failure} focus={false} />
  );

// Sends texts as issue's override (none clears it); the overrides are read again after it.
const useModelSend = (client: Api, issue: string) => {
  const queries = useQueryClient();
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  // The override's timestamp after the edit ('none' once cleared), or null where the watcher refused it.
  const send = async (texts: string[], expect: string): Promise<string | null> => {
    setSending(true);
    setFailed(null);
    try {
      const answer = await client.POST('/api/models', { body: { issue, texts, expect } });
      const { data, error } = answer;
      if (data === undefined) {
        // A refusal may be that the override changed since it was read: it is read again.
        void queries.invalidateQueries({ queryKey: ['models'] });
        setFailed(refusalText(error));
        return null;
      }
      // The answer is the overrides after the edit: kept as read, so a failed read after it does not bring the ones before it back.
      queries.setQueryData(['models'], received(answer));
      // A read that started before the edit would answer with the overrides before it: it is cancelled and read again.
      await queries.invalidateQueries({ queryKey: ['models'] });
      return overrideOf({ overrides: data, failure: null }, issue)?.at ?? 'none';
    } catch (error) {
      setFailed(text('ui.unreachable'));
      throw error;
    } finally {
      setSending(false);
    }
  };
  return { sending, failed, send };
};

type Kind = 'vendor' | 'model' | 'effort';
const KINDS: readonly Kind[] = ['vendor', 'model', 'effort'];
type Picks = Record<Kind, string | null>;
// A scope's picks as shown, and as stored, the vendor it runs on (its own or the task's) and where each effort is valid.
type Step = {
  scope: string;
  picks: Picks;
  stored: Picks;
  by: string | null;
  storedBy: string | null;
  efforts: Efforts;
};
// The grades a model pick may name; any other model pick is a target of its own.
const GRADES = new Set(['fast', 'standard', 'frontier']);
const NONE: Picks = { vendor: null, model: null, effort: null };
// A scope's unsent picks, with the override timestamp read when its first change was made.
type Draft = { picks: Picks; at: string };

// The values of a scope's texts, each of its kind, as the form starts from them: the first text of a kind.
const picksOf = (texts: readonly string[], scope: string): Picks => {
  const own = texts.map(partsOf).filter((p) => p.scope === scope);
  return {
    vendor: own.find((p) => p.kind === 'vendor')?.value ?? null,
    model: own.find((p) => p.kind === 'model')?.value ?? null,
    effort: own.find((p) => p.kind === 'effort')?.value ?? null,
  };
};

// The texts of a scope's picks, as an override states them.
const textsOf = (scope: string, picks: Picks): string[] =>
  KINDS.flatMap((kind) => {
    const value = picks[kind];
    return value === null ? [] : [scope === 'task' ? `${kind}:${value}` : `${kind}:${scope}:${value}`];
  });

// The choices of a scope and kind, as the risk class allows them, while stored ones not offered still show.
const valuesOf = (
  choices: readonly string[] | null,
  scope: string,
  kind: Kind,
  { picked = null, fits = () => true }: { picked?: string | null; fits?: (value: string) => boolean } = {},
): string[] => {
  const listed = (choices ?? [])
    .map(partsOf)
    .filter((p) => p.kind === kind && p.scope === scope && fits(p.value))
    .map((p) => p.value);
  return picked === null || listed.includes(picked) ? listed : [picked, ...listed];
};

// Why a vendor and a grade cannot be picked together, or null: the vendor's grade table has no model of the grade.
const pairRefusal = ({ vendor, model }: Picks, grades: Grades): string | null =>
  vendor !== null &&
  model !== null &&
  GRADES.has(model) &&
  grades[vendor] !== undefined &&
  !grades[vendor][model]?.length
    ? text('ui.model.pair', { vendor: valueName('vendor', vendor, grades), grade: valueName('model', model, {}) })
    : null;

// Why a step's picks cannot be set, or null: a vendor whose grade table has no model of the picked grade, or a pick the
// class does not allow, which the choices, once read, list; a pick as stored is never refused, as the choices omit an explicit model.
const refusalOf = (
  { scope, picks, stored, by, storedBy, efforts }: Step,
  choices: readonly string[] | null,
  grades: Grades,
): string | null => {
  const pair = pairRefusal(picks, grades);
  if (pair !== null) return pair;
  if (choices === null) return null;
  const unchanged = (kind: Kind): boolean => picks[kind] === stored[kind] && picks.vendor === stored.vendor;
  const effortKept = picks.effort === stored.effort && by === storedBy;
  if (picks.effort !== null && !effortKept && !effortFits(efforts, scope, picks.effort, by)) {
    return text('ui.model.effort-vendor');
  }
  const refused = KINDS.find(
    (kind) => picks[kind] !== null && !unchanged(kind) && !valuesOf(choices, scope, kind).includes(picks[kind] ?? ''),
  );
  return refused === undefined ? null : text('ui.model.none');
};

// A list of one kind of choice of one step, whose options are named as the owner reads them.
const Picker = ({
  kind,
  scope,
  issue,
  choices,
  picks,
  grades,
  efforts,
  vendor,
  set,
}: {
  kind: Kind;
  scope: string;
  issue: string;
  choices: readonly string[] | string | null;
  picks: Picks;
  grades: Grades;
  efforts: Efforts;
  /** The vendor the step runs on, its own or the task's, which names its grades. */
  vendor: string | null;
  set: (value: string | null) => void;
}): ReactNode => (
  <Select
    size="xs"
    w={kind === 'model' ? 230 : 120}
    clearable
    aria-label={text('ui.model.pick', { kind, scope: scopeName(scope), issue })}
    placeholder={text('ui.model.placeholder', { kind })}
    nothingFoundMessage={
      typeof choices === 'string' ? choices : text(choices === null ? 'ui.model.loading' : 'ui.model.none')
    }
    data={valuesOf(typeof choices === 'object' ? choices : null, scope, kind, {
      picked: picks[kind],
      fits: (value) => kind !== 'effort' || effortFits(efforts, scope, value, vendor),
    }).map((value) => ({
      value,
      label: valueName(kind, value, grades, kind === 'model' ? vendor : null),
    }))}
    // Inside a popover, a list in a portal would close it on a click.
    comboboxProps={{ withinPortal: false }}
    value={picks[kind]}
    onChange={set}
  />
);

// Set and Clear of one step.
const StepButtons = ({
  scope,
  issue,
  settable,
  stored,
  sending,
  send,
  clear,
}: {
  scope: string;
  issue: string;
  settable: boolean;
  stored: boolean;
  sending: boolean;
  send: () => void;
  clear: () => void;
}): ReactNode => (
  <>
    <Button
      size="compact-sm"
      loading={sending}
      aria-label={text('ui.model.step-set', { scope: scopeName(scope), issue })}
      disabled={!settable}
      onClick={send}
    >
      {text('ui.model.set')}
    </Button>
    <Button
      size="compact-sm"
      variant="default"
      aria-label={text('ui.model.step-clear', { scope: scopeName(scope), issue })}
      disabled={sending || !stored}
      onClick={clear}
    >
      {text('ui.model.clear')}
    </Button>
  </>
);

// picks with value for kind; a vendor that its effort is not valid with drops the effort.
const pickedWith = (
  picks: Picks,
  kind: Kind,
  value: string | null,
  { scope, efforts }: { scope: string; efforts: Efforts },
): Picks => {
  const next = { ...picks, [kind]: value };
  return kind === 'vendor' && value !== null && next.effort !== null && !effortFits(efforts, scope, next.effort, value)
    ? { ...next, effort: null }
    : next;
};

// The vendor, model and effort lists of one step.
const StepPickers = ({
  scope,
  issue,
  choices,
  picks,
  grades,
  efforts,
  vendor,
  change,
}: {
  scope: string;
  issue: string;
  choices: readonly string[] | string | null;
  picks: Picks;
  grades: Grades;
  efforts: Efforts;
  vendor: string | null;
  change: (picks: Picks) => void;
}): ReactNode =>
  KINDS.map((kind) => (
    <Picker
      key={kind}
      kind={kind}
      scope={scope}
      issue={issue}
      choices={choices}
      picks={picks}
      grades={grades}
      efforts={efforts}
      vendor={vendor}
      set={(value) => change(pickedWith(picks, kind, value, { scope, efforts }))}
    />
  ));

// Whether Set has something to send. Until the flow's steps are read nothing is sent: the stored texts of the steps not
// shown would be dropped.
const settableOf = (step: Step, choices: readonly string[] | string | null, grades: Grades): boolean =>
  readOf(choices) !== null &&
  KINDS.some((kind) => step.picks[kind] !== null) &&
  refusalOf(step, readOf(choices), grades) === null;

// One flow step's row: its vendor, model and effort lists, then Set and Clear for that step alone.
const StepRow = ({
  step,
  issue,
  choices,
  grades,
  sending,
  change,
  send,
}: {
  step: Step;
  issue: string;
  choices: readonly string[] | string | null;
  grades: Grades;
  sending: boolean;
  change: (picks: Picks) => void;
  send: (picks: Picks) => void;
}): ReactNode => {
  const { scope, picks, efforts } = step;
  return (
    <Group gap="xs" wrap="nowrap" role="group" aria-label={scopeName(scope)}>
      <Text size="sm" w={70} fw={500}>
        {scopeName(scope)}
      </Text>
      <StepPickers
        scope={scope}
        issue={issue}
        choices={choices}
        picks={picks}
        grades={grades}
        efforts={efforts}
        vendor={step.by}
        change={change}
      />
      <StepButtons
        scope={scope}
        issue={issue}
        settable={settableOf(step, choices, grades)}
        stored={KINDS.some((kind) => step.stored[kind] !== null) && readOf(choices) !== null}
        sending={sending}
        send={() => send(picks)}
        clear={() => send(NONE)}
      />
    </Group>
  );
};

// The one line under the steps: why a step cannot be set, why a send failed, or the override as the owner reads it.
const StatusLine = ({
  refused,
  failed,
  read,
  override,
  grades,
}: {
  refused: string | null;
  failed: string | null;
  read: OverridesRead;
  override: Override | undefined | null;
  grades: Grades;
}): ReactNode => {
  if (refused !== null) {
    return (
      <Text size="sm" c="red" lineClamp={1}>
        {refused}
      </Text>
    );
  }
  return failed === null ? (
    <OverrideLine read={read} override={override} grades={grades} />
  ) : (
    <Failed message={failed} focus={false} />
  );
};

// The stored texts of the other steps; a text of a step the flow lacks is dropped: the server refuses it, and no row clears it.
const keptTexts = (stored: string[], scope: string, scopes: string[]): string[] =>
  stored.filter((choice) => partsOf(choice).scope !== scope && scopes.includes(partsOf(choice).scope));

const firstRefusal = (
  scopes: string[],
  stepFor: (scope: string) => Step,
  choices: ReturnType<typeof readOf>,
  grades: ReturnType<typeof gradesOf>,
): string | null =>
  scopes.map((scope) => refusalOf(stepFor(scope), choices, grades)).find((why) => why !== null) ?? null;

// The drafts after a write of scope: its own goes unless edited meanwhile, and those made from the override it replaced move to the one it made.
const rebased = (
  drafts: Record<string, Draft>,
  { scope, draft, from, to }: { scope: string; draft: Draft | undefined; from: string; to: string },
): Record<string, Draft> =>
  Object.fromEntries(
    Object.entries(drafts).flatMap(([key, d]) =>
      key === scope && d === draft ? [] : [[key, d.at === from ? { ...d, at: to } : d]],
    ),
  );

// The vendor a scope's grades are named for: its own, else the task's for a step.
const vendorOf = (scope: string, picks: Picks, stored: readonly string[]): string | null =>
  picks.vendor ?? (scope === 'task' ? null : picksOf(stored, 'task').vendor);

// Drops every unsent pick, so the form starts again from what is stored; always shown, so the form keeps its size.
const DiscardButton = ({ unsent, discard }: { unsent: boolean; discard: () => void }): ReactNode => (
  <Button size="compact-sm" variant="default" disabled={!unsent} onClick={discard}>
    {text('ui.model.discard')}
  </Button>
);

// Sends a scope's picks as its stored texts' replacement; the texts of other steps stay as stored.
const useScopeSend = ({
  client,
  issue,
  stored,
  scopes,
  at,
  picked,
  setPicked,
}: {
  client: Api;
  issue: string;
  stored: string[];
  scopes: string[];
  at: string;
  picked: Record<string, Draft>;
  setPicked: (update: (drafts: Record<string, Draft>) => Record<string, Draft>) => void;
}) => {
  const { sending, failed, send } = useModelSend(client, issue);
  const sendScope = (scope: string, picks: Picks): void => {
    // The edit is refused where the override changed since the read its draft was made from, as another session may have.
    // The scope's draft goes once the edit is taken, unless it was edited meanwhile; a refused edit keeps it.
    const draft = picked[scope];
    const sentAt = draft?.at ?? at;
    void send([...textsOf(scope, picks), ...keptTexts(stored, scope, scopes)], sentAt).then((now) => {
      if (now !== null) setPicked((drafts) => rebased(drafts, { scope, draft, from: sentAt, to: now }));
    });
  };
  return { sending, failed, sendScope };
};

// A scope's step: its picks as shown, as stored, and the vendor it runs on.
const stepOf = (scope: string, picks: Picks, stored: readonly string[], efforts: Efforts): Step => ({
  scope,
  picks,
  stored: picksOf(stored, scope),
  by: vendorOf(scope, picks, stored),
  storedBy: vendorOf(scope, picksOf(stored, scope), stored),
  efforts,
});

/**
 * A vendor (optional, an active agent), a grade and an effort for each of issue's flow steps and for the whole task, from the
 * choices its risk class allows (`cedarloom model choices`), each step set as the app's override, which replaces the stored
 * one, or cleared. A step's picks stay as they are until it is set or cleared.
 */
const ModelForm = ({ client, issue, read }: { client: Api; issue: string; read: OverridesRead }): ReactNode => {
  const override = overrideOf(read, issue);
  const stored = override?.texts ?? [];
  const listed = useAnswer(['model-choices', issue], () =>
    client.GET('/api/model-choices', { params: { query: { issue } } }),
  );
  const data = dataOf(listed.answered);
  const choices = data?.choices ?? failureOf(listed.answered);
  const grades = data?.grades ?? gradesOf(read.overrides?.grades, issue);
  const at = override?.at ?? 'none';
  const [picked, setPicked] = useState<Record<string, Draft>>({});
  const scopes = stepsOf(data);
  const efforts = effortsOf(data);
  const picksFor = (scope: string): Picks => picked[scope]?.picks ?? picksOf(stored, scope);
  const { sending, failed, sendScope } = useScopeSend({ client, issue, stored, scopes, at, picked, setPicked });
  const refused = firstRefusal(
    scopes,
    (scope) => stepOf(scope, picksFor(scope), stored, efforts),
    readOf(choices),
    grades,
  );
  return (
    <Stack gap={4}>
      {scopes.map((scope) => (
        <StepRow
          key={scope}
          step={stepOf(scope, picksFor(scope), stored, efforts)}
          issue={issue}
          choices={choices}
          grades={grades}
          sending={sending}
          change={(picks) => setPicked({ ...picked, [scope]: { picks, at: picked[scope]?.at ?? at } })}
          send={(picks) => sendScope(scope, picks)}
        />
      ))}
      <StatusLine refused={refused} failed={failed} read={read} override={override} grades={grades} />
      <DiscardButton unsent={Object.keys(picked).length > 0} discard={() => setPicked({})} />
    </Stack>
  );
};

// Where each effort is valid, once the choices are read.
const effortsOf = (data: { efforts: Efforts } | null): Efforts => data?.efforts ?? {};

// The task and each step of the flow, once the choices are read.
const stepsOf = (data: { steps: string[] } | null): string[] => ['task', ...(data?.steps ?? [])];

// The choices once read, else none.
const readOf = (choices: readonly string[] | string | null): readonly string[] | null =>
  typeof choices === 'object' ? choices : null;

/** The Model control of a task's page: its override and the form that changes it, which starts from the override once read. */
export const ModelOverride = ({ client, issue }: { client: Api; issue: string }): ReactNode => {
  const read = useModelOverrides(client);
  const override = overrideOf(read, issue);
  if (override === null) return <OverrideLine read={read} override={override} />;
  return <ModelForm key={issue} client={client} issue={issue} read={read} />;
};

// A queue cell's label: the override's texts as the owner reads them, the class's models, or that the read runs.
const cellOf = (override: Override | undefined | null, grades: Grades): string => {
  if (override === null) return text('ui.model.reading');
  return override === undefined ? text('ui.model.default') : textsName(override.texts, grades);
};

/** A queue row's Model control, of a fixed width: the override's texts, or the class's models, opening the form over the table. */
export const ModelCell = ({ client, issue, read }: { client: Api; issue: string; read: OverridesRead }): ReactNode => {
  const override = overrideOf(read, issue);
  const label =
    read.failure === null ? cellOf(override, gradesOf(read.overrides?.grades, issue)) : text('ui.model.unread');
  return (
    <Popover position="bottom-end" withinPortal trapFocus>
      <Popover.Target>
        <Button
          size="compact-sm"
          variant="default"
          w={160}
          title={label}
          aria-label={text('ui.model.open', { issue, label })}
          disabled={override === null}
        >
          {label}
        </Button>
      </Popover.Target>
      <Popover.Dropdown>
        <ModelForm client={client} issue={issue} read={read} />
      </Popover.Dropdown>
    </Popover>
  );
};
