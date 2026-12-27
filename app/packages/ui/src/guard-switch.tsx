import type { ConfigScope, GuardList, JsonValue, SettingsRead } from '@cedarloom/core';
import { Alert, Button, Group, Stack, Switch, Text } from '@mantine/core';
import { Lock } from 'lucide-react';
import { type FormEvent, type ReactNode, type Ref, useId, useRef, useState } from 'react';
import type { Api } from './api.ts';
import type { Feedback } from './feedback-line.tsx';
import { useLost } from './frame.tsx';
import { OWN_PREFIX } from './guard-draft.ts';
import { GuardAction, GuardReason, SaveButton } from './guard-fields.tsx';
import { GuardForm } from './guard-form.tsx';
import { fixedBy, GuardPane, RuleWords, Said } from './guard-pane.tsx';
import {
  entryAt,
  errorsOf,
  feedbackOf,
  fieldChange,
  type Rule,
  type RuleChange,
  type RuleWrite,
  switchedOn,
  useRuleSettings,
  useRuleWrite,
} from './guard-write.ts';
import { FailedAnswer, focusedInPlace } from './load.tsx';
import { text } from './message.ts';
import { Overridden } from './overridden.tsx';
import { valueAt } from './setting-rows.ts';

const ACTIONS = ['refuse', 'ask', 'allow'] as const;

// The last of the scopes over the user config's top level that keeps the rule on, by its switch or an action; none may loosen one.
const keeperOf = ({ values }: SettingsRead, id: string): ConfigScope | undefined =>
  (['owner', 'local', 'project'] as const).findLast((scope) => {
    const entry = valueAt(values[scope], ['guard', 'rules', id]);
    return valueAt(entry, ['enabled']) === true || valueAt(entry, ['action']) !== undefined;
  });

/** A change that loosens the guard, which the page asks about first. */
type Loosening = { kind: 'off' | 'ask' | 'allow' | 'delete'; change: Omit<RuleChange, 'id'> };

// What the change lets pass; a rule whose match is what the guard cannot read also hides what other rules refuse.
const SureWords = ({ kind, rule, id }: { kind: Loosening['kind']; rule: Rule; id: string }): ReactNode => {
  const { when } = rule.examples;
  return (
    <Stack gap="xs" id={id} className="guard-sure-words" tabIndex={0}>
      <Text size="sm" fw={600}>
        {text('ui.guards.sure.ask', { kind, description: rule.description })}
      </Text>
      {rule.id.endsWith('-unread') && kind !== 'ask' && (
        <Alert color="red" title={text('ui.guards.off.unread')}>
          {text('ui.guards.off.unread.why')}
        </Alert>
      )}
      {when !== null && <Text size="sm">{text('ui.guards.when', { when })}</Text>}
    </Stack>
  );
};

// The question before such a change, in the foot of the side column: what every agent can then do. The focus starts on Cancel,
// so a held Enter key loosens nothing.
const Sure = ({
  kind,
  rule,
  off,
  confirm,
  cancel,
}: {
  kind: Loosening['kind'];
  rule: Rule;
  off: boolean;
  confirm: () => void;
  cancel: () => void;
}): ReactNode => {
  const words = useId();
  return (
    <div
      role="group"
      className="guard-sure"
      aria-label={text('ui.guards.sure', { kind })}
      aria-describedby={words}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        // Escape takes the question back, and only without one closes the column.
        event.stopPropagation();
        cancel();
      }}
    >
      <SureWords id={words} kind={kind} rule={rule} />
      <Group gap="xs" justify="flex-end">
        <Button size="xs" variant="default" onClick={cancel} ref={focusedInPlace}>
          {text('ui.feature.cancel')}
        </Button>
        <Button size="xs" color="red.9" disabled={off} onClick={confirm}>
          {text('ui.guards.sure', { kind })}
        </Button>
      </Group>
    </div>
  );
};

type ChangeRule = (change: Omit<RuleChange, 'id'>, loosens?: Loosening['kind'] | null) => void;

// Sends a change of the rule, one that loosens it only once the question it leaves in `asked` is answered; `back` ends that
// question, and any other change takes it back. `first` is the question the rule opens with, `ended` told once it is over.
const useRuleChange = (id: string, write: RuleWrite, first: Loosening | null, ended: () => void) => {
  const [asked, setAsked] = useState(first);
  const control = useRef<HTMLInputElement>(null);
  // The question's buttons go once pressed, and the focus with them.
  const back = (): void => {
    ended();
    setAsked(null);
    control.current?.focus();
  };
  const change: ChangeRule = (next, loosens = null) => {
    if (write.sending) return;
    ended();
    setAsked(loosens === null ? null : { kind: loosens, change: next });
    if (loosens === null) void write.send({ id, ...next });
  };
  return { control, asked, back, change };
};

// The reason of the owner's own words for a built-in rule; an empty one brings the built-in reason back.
const OwnReason = ({
  entry,
  write,
  change,
}: {
  entry: JsonValue | undefined;
  write: RuleWrite;
  change: ChangeRule;
}): ReactNode => {
  const [typed, setTyped] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const held = valueAt(entry, ['reason']);
  const saved = typeof held === 'string' ? held : '';
  const value = typed ?? saved;
  const off = value.trim() === saved || write.sending;
  // An error goes once the field is edited.
  const error = write.variables?.change === 'reason' && value === sent ? errorsOf(write)?.get('reason') : undefined;
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (off) return;
    setSent(value);
    change({
      ...fieldChange(entry, 'reason', value.trim() || null),
      change: 'reason',
      made: () => setTyped((now) => (now === typed ? null : now)),
    });
  };
  return (
    <form onSubmit={submit}>
      <GuardReason
        value={value}
        error={error && text('ui.guards.form.error', { error })}
        type={(reason) => setTyped(reason)}
      />
      <SaveButton off={off} />
    </form>
  );
};

/** What the user config holds for the rule and what that comes to; nothing of it before the settings are read. */
export const heldOf = ({ id, row, state, action: does, ships }: Rule, read: SettingsRead | null) => {
  const entry = read === null ? undefined : entryAt(read, id);
  const action = ACTIONS.find((one) => one === valueAt(entry, ['action'])) ?? ships;
  const isOff = valueAt(entry, ['enabled']) === false;
  // The setting that decides the rule lets its calls pass, which no switch here changes.
  const isPassed = row !== null && does === 'allow' && state !== 'off';
  return {
    isRead: read !== null,
    entry,
    keeper: read === null ? undefined : keeperOf(read, id),
    action,
    isOff,
    isPassed,
    isOn: read === null ? state !== 'off' : !isOff && !isPassed && (action !== 'allow' || ships === 'allow'),
  };
};
type Held = ReturnType<typeof heldOf>;

// The change that switches a rule off, which is asked about first.
const switchedOff = (entry: JsonValue | undefined): Loosening => ({
  kind: 'off',
  change: { ...fieldChange(entry, 'enabled', false), change: 'off' },
});

const Head = ({
  held: { isRead, entry, isOn, isPassed },
  control,
  change,
}: {
  held: Held;
  control: Ref<HTMLInputElement>;
  change: ChangeRule;
}): ReactNode => {
  const lost = useLost();
  const off = switchedOff(entry);
  return (
    <>
      <Switch
        ref={control}
        label={text('ui.guards.switch')}
        checked={isOn}
        disabled={!isRead || isPassed || lost}
        onChange={({ currentTarget: { checked } }) =>
          checked ? change({ ...switchedOn(entry), change: 'on' }) : change(off.change, off.kind)
        }
      />
      {isPassed && <Text size="sm">{text('ui.guards.row.passes')}</Text>}
    </>
  );
};

// What a config above the user's own keeps on, whatever the switch says.
const Keeper = ({ held: { keeper } }: { held: Held }): ReactNode =>
  keeper !== undefined && <Text size="sm">{text('ui.guards.kept', { scope: keeper })}</Text>;

type PartProps = { rule: Rule; held: Held; write: RuleWrite; change: ChangeRule };

// What the owner sets of a built-in rule beside its switch. A row of the actions setting decides the action of some.
const BuiltIn = ({
  rule: { row, ships },
  held: { isRead, entry, action, isOff },
  write,
  change,
}: PartProps): ReactNode => (
  <>
    {row === null && (
      <GuardAction
        value={action}
        values={ACTIONS}
        disabled={!isRead || isOff}
        choose={(next) =>
          change(
            { ...fieldChange(entry, 'action', next === ships ? null : next), change: 'action' },
            next !== 'refuse' && ACTIONS.indexOf(next) > ACTIONS.indexOf(action) ? next : null,
          )
        }
      />
    )}
    {isRead && <OwnReason entry={entry} write={write} change={change} />}
  </>
);

const OwnForm = ({
  rule: { id },
  held: { entry, action },
  write,
  change,
  said,
}: PartProps & { said: ReactNode }): ReactNode => (
  <GuardForm
    id={id}
    entry={entry}
    taken={() => false}
    write={write}
    said={said}
    save={(next) => change(next, action === 'refuse' && valueAt(next.value, ['action']) === 'ask' ? 'ask' : null)}
  />
);

const TakeOut = ({ isOwn, off, take }: { isOwn: boolean; off: boolean; take: () => void }): ReactNode => (
  <>
    {!isOwn && (
      <Text size="xs" c="dimmed" className="guard-foot-words">
        {text('ui.guards.reset.how')}
      </Text>
    )}
    <Button size="xs" variant="default" disabled={off} onClick={take}>
      {text(isOwn ? 'ui.guards.delete' : 'ui.guards.reset')}
    </Button>
  </>
);

// The foot of the side column: the question, or how to take the rule out of the user config. An own rule is deleted, a
// built-in one goes back to what it ships as.
const Foot = ({
  rule,
  held: { entry },
  write,
  change: { asked, back, change },
  deleted,
}: {
  rule: Rule;
  held: Held;
  write: RuleWrite;
  change: ReturnType<typeof useRuleChange>;
  deleted: () => void;
}): ReactNode => {
  const lost = useLost();
  const isOwn = rule.provider === 'own';
  const make = (next: Omit<RuleChange, 'id'>): void => {
    if (write.sending) return;
    back();
    change(next);
  };
  if (asked !== null)
    return (
      <Sure
        kind={asked.kind}
        rule={rule}
        off={write.sending || lost}
        cancel={back}
        confirm={() => make(asked.change)}
      />
    );
  return (
    <TakeOut
      isOwn={isOwn}
      off={entry === undefined || lost}
      take={() =>
        isOwn
          ? change({ value: null, change: 'deleted', made: deleted }, 'delete')
          : make({ value: null, change: 'reset' })
      }
    />
  );
};

type ControlsProps = {
  rule: Rule;
  children: ReactNode;
  close: () => void;
  write: RuleWrite;
  feedback: Feedback;
  /** Whether `feedback` is about a change made in another pane, as the form of a new rule. */
  moved: boolean;
  deleted: () => void;
  setting: ReturnType<typeof useRuleSettings>;
  /** Whether the rule opens with the question that switches it off. */
  asks: boolean;
  /** Called once that question is answered or taken back. */
  ended: () => void;
};

const Controls = ({
  rule,
  children,
  close,
  write,
  deleted,
  setting,
  asks,
  ended,
  ...last
}: ControlsProps): ReactNode => {
  const { id } = rule;
  const held = heldOf(rule, setting.read);
  const { isRead, isOn, entry } = held;
  const changes = useRuleChange(id, write, asks && isRead && isOn ? switchedOff(entry) : null, ended);
  const { control, change } = changes;
  const isOwn = rule.provider === 'own';
  const hasForm = isOwn && entry !== undefined;
  const said = (
    <Said {...last}>
      <FailedAnswer {...setting.settings} />
    </Said>
  );
  return (
    <GuardPane
      title={id}
      close={close}
      footKey={changes.asked?.kind ?? null}
      foot={<Foot rule={rule} held={held} write={write} change={changes} deleted={deleted} />}
    >
      <Stack gap="sm">
        <RuleWords rule={rule}>{rule.description}</RuleWords>
        <Head held={held} control={control} change={change} />
        {/* The form of an own rule holds the line beside its Save. */}
        {!hasForm && said}
        <Keeper held={held} />
        <Overridden settingKey={`guard.rules.${id}`} />
        {!isOwn && <BuiltIn rule={rule} held={held} write={write} change={change} />}
        {hasForm && <OwnForm rule={rule} held={held} write={write} change={change} said={said} />}
        {children}
      </Stack>
    </GuardPane>
  );
};

// A rule the page may not change: its switch off limits, a lock and who holds it.
const LockedRule = ({
  rule,
  by,
  close,
  feedback,
  children,
}: Pick<ControlsProps, 'rule' | 'close' | 'feedback' | 'children'> & { by: string }): ReactNode => (
  <GuardPane title={rule.id} close={close}>
    <Stack gap="sm">
      <RuleWords rule={rule}>{rule.description}</RuleWords>
      <Group gap="xs" wrap="nowrap">
        <Switch label={text('ui.guards.switch')} checked={rule.state !== 'off'} disabled readOnly />
        <Lock size={16} aria-hidden className="guard-lock" />
      </Group>
      <Text size="sm">{text('ui.guards.fixed', { by })}</Text>
      {/* What the last write came to, where the read after it took the switch and its focus away. */}
      {feedback !== null && <Said feedback={feedback} moved />}
      {children}
    </Stack>
  </GuardPane>
);

type PaneProps = { client: Api; guard: GuardList; close: () => void };

/**
 * The side column of a rule: its controls, which write the user config, over the rule's details as `children`; or its switch
 * locked, with why. A change that loosens the guard asks first in the foot, so nothing moves. `done` is what the pane before
 * this one did to it.
 */
export const GuardSwitch = ({
  client,
  guard,
  done,
  children,
  ...shown
}: PaneProps &
  Pick<ControlsProps, 'rule' | 'children' | 'deleted' | 'asks' | 'ended'> & { done: Feedback }): ReactNode => {
  const setting = useRuleSettings(client);
  const write = useRuleWrite(client);
  const { rule, close } = shown;
  const by = fixedBy(guard, rule);
  const last = feedbackOf(write);
  const feedback = last ?? done;
  if (by === null)
    return (
      <Controls {...shown} setting={setting} write={write} feedback={feedback} moved={done !== null && last === null}>
        {children}
      </Controls>
    );
  return (
    <LockedRule rule={rule} by={by} close={close} feedback={feedback}>
      {children}
    </LockedRule>
  );
};

/** The form of a rule still to be added; `added` is called with its id once the list holds it. */
export const NewRule = ({ client, guard, close, added }: PaneProps & { added: (id: string) => void }): ReactNode => {
  const { settings, read } = useRuleSettings(client);
  const write = useRuleWrite(client);
  const pane = useRef<HTMLDivElement>(null);
  const save = async (change: RuleChange): Promise<void> => {
    let isMade = false;
    await write.send({
      ...change,
      made: () => {
        isMade = true;
      },
    });
    // Gone where another rule was opened meanwhile.
    if (isMade && pane.current !== null) added(change.id);
  };
  return (
    <GuardPane title={text('ui.guards.add')} close={close}>
      <Stack ref={pane} gap="sm">
        {guard.warnings.length > 0 && <Text size="sm">{text('ui.guards.fixed', { by: 'config' })}</Text>}
        <FailedAnswer {...settings} />
        {guard.warnings.length === 0 && read !== null && (
          <GuardForm
            id={OWN_PREFIX}
            entry={undefined}
            taken={(id) => entryAt(read, id) !== undefined}
            write={write}
            said={<Said feedback={feedbackOf(write)} />}
            save={(change) => void save(change)}
          />
        )}
      </Stack>
    </GuardPane>
  );
};
