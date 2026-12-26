import type { ConfigScope, GuardList, JsonValue, SettingsRead } from '@cedarloom/core';
import { Alert, Button, Group, Stack, Switch, Text, Title } from '@mantine/core';
import { type FormEvent, type ReactNode, type Ref, useRef, useState } from 'react';
import type { Api } from './api.ts';
import { ConfirmBox } from './confirm-box.tsx';
import { type Feedback, FeedbackLine } from './feedback-line.tsx';
import { OWN_PREFIX } from './guard-draft.ts';
import { GuardAction, GuardReason, SaveButton } from './guard-fields.tsx';
import { GuardForm } from './guard-form.tsx';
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

/** Why the page changes no rule, as `ui.guards.fixed` words it: it guards the guard itself, an own one is no rule of the user config, an administrator's lock decides or a config file is refused; else null. */
export const fixedBy = (
  { lock, warnings }: Pick<GuardList, 'lock' | 'warnings'>,
  { state, provider, origin }: Pick<Rule, 'state' | 'provider' | 'origin'>,
): 'rule' | 'repository' | 'section' | 'lock' | 'config' | null => {
  if (state === 'locked') return 'rule';
  const isOwn = provider === 'own';
  if (isOwn && origin === 'project') return 'repository';
  // Beside a lock, one with a fault too, only its own settings change a built-in rule; own rules of the user config hold there too.
  if (isOwn ? origin === 'lock' : lock.some((one) => one.state !== 'none')) return 'lock';
  if (isOwn && origin !== 'user') return 'section';
  return warnings.length > 0 ? 'config' : null;
};

// The last of the scopes over the user config's top level that keeps the rule on, by its switch or an action; none may loosen one.
const keeperOf = ({ values }: SettingsRead, id: string): ConfigScope | undefined =>
  (['owner', 'local', 'project'] as const).findLast((scope) => {
    const entry = valueAt(values[scope], ['guard', 'rules', id]);
    return valueAt(entry, ['enabled']) === true || valueAt(entry, ['action']) !== undefined;
  });

// Scrolls the pane of the open rule, and not the page, until `node` is at its top; on a narrow window, where the pane does not
// scroll by itself, the page as far as `node` needs.
const toTopOfPane = (node: HTMLElement | null): void => {
  const pane = node?.closest('.guards-rule');
  if (!node || !pane) return;
  if (getComputedStyle(pane).overflowY === 'auto')
    pane.scrollBy({ top: node.getBoundingClientRect().top - pane.getBoundingClientRect().top });
  else node.scrollIntoView({ block: 'nearest' });
};

// Focuses `node` where the control that had the focus is gone, and takes it from no other field.
const focusedIfLost = (node: HTMLElement | null): void => {
  if (document.activeElement === document.body) focusedInPlace(node);
};

/** What the last change came to, as high without one. `moved`: the change took the control that had the focus away. */
export const Said = ({
  feedback,
  moved = false,
  children,
}: {
  feedback: Feedback;
  moved?: boolean;
  children?: ReactNode;
}): ReactNode => (
  <section
    ref={moved ? focusedIfLost : undefined}
    className="guards-said"
    tabIndex={0}
    aria-label={text('ui.guards.said')}
  >
    <FeedbackLine feedback={feedback} />
    {children}
  </section>
);

/** A change that loosens the guard, which the page asks about first. */
type Loosening = { kind: 'off' | 'ask' | 'allow' | 'delete'; change: Omit<RuleChange, 'id'> };

// What passes once the rule is changed so, with the calls it catches now as `sample`.
const Sure = ({
  kind,
  rule: {
    id,
    description,
    examples: { when },
  },
  sample,
  confirm,
  cancel,
}: {
  kind: Loosening['kind'];
  rule: Rule;
  sample: ReactNode;
  confirm: () => void;
  cancel: () => void;
}): ReactNode => (
  <ConfirmBox
    label={text('ui.guards.sure', { kind })}
    prompt={text('ui.guards.sure.ask', { kind, description })}
    sending={false}
    danger
    inPlace
    confirmLabel={text('ui.guards.sure', { kind })}
    onConfirm={confirm}
    onCancel={cancel}
  >
    {/* The rules whose match is what the guard cannot read. */}
    {id.endsWith('-unread') && kind !== 'ask' && (
      <Alert color="red" title={text('ui.guards.off.unread')}>
        {text('ui.guards.off.unread.why')}
      </Alert>
    )}
    {sample}
    {when !== null && <Text size="sm">{text('ui.guards.when', { when })}</Text>}
  </ConfirmBox>
);

type ChangeRule = (change: Omit<RuleChange, 'id'>, loosens?: Loosening['kind'] | null) => void;

// Sends a change of the rule, one that loosens it only once the question it leaves in `asked` is answered; `back` ends that question.
const useRuleChange = (id: string, write: RuleWrite) => {
  const [asked, setAsked] = useState<Loosening | null>(null);
  const control = useRef<HTMLInputElement>(null);
  // Reset and the question's buttons go once pressed, and the focus with them.
  const back = (): void => {
    setAsked(null);
    // The pane first: the page then scrolls to the switch only on a narrow window, where the pane does not scroll by itself.
    control.current?.closest('.guards-rule')?.scrollTo({ top: 0 });
    control.current?.focus();
  };
  const change: ChangeRule = (next, loosens = null) => {
    if (write.sending) return;
    if (loosens === null) void write.send({ id, ...next });
    else setAsked({ kind: loosens, change: next });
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

// What the user config holds for the rule and what that comes to; nothing of it before the settings are read.
const heldOf = ({ id, row, state, action: does, ships }: Rule, read: SettingsRead | null) => {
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

type HeadProps = { rule: Rule; held: Held; control: Ref<HTMLInputElement>; change: ChangeRule; deleted: () => void };

const Head = ({ rule, held, control, change, reset, deleted }: HeadProps & { reset: () => void }): ReactNode => {
  const { isRead, entry, isOn, isPassed } = held;
  const isOwn = rule.provider === 'own';
  return (
    <>
      <Group justify="space-between" wrap="nowrap">
        <Switch
          ref={control}
          label={text('ui.guards.switch')}
          checked={isOn}
          disabled={!isRead || isPassed}
          onChange={({ currentTarget: { checked } }) =>
            checked
              ? change({ ...switchedOn(entry), change: 'on' })
              : change({ ...fieldChange(entry, 'enabled', false), change: 'off' }, 'off')
          }
        />
        <Button
          size="compact-xs"
          variant="default"
          disabled={entry === undefined}
          onClick={() => (isOwn ? change({ value: null, change: 'deleted', made: deleted }, 'delete') : reset())}
        >
          {text(isOwn ? 'ui.guards.delete' : 'ui.guards.reset')}
        </Button>
      </Group>
      {!isOwn && (
        <Text size="xs" c="dimmed">
          {text('ui.guards.reset.how')}
        </Text>
      )}
      {isPassed && <Text size="sm">{text('ui.guards.row.passes')}</Text>}
    </>
  );
};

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

type ControlsProps = {
  rule: Rule;
  /** What the rule catches, for example. */
  sample: ReactNode;
  children: ReactNode;
  write: RuleWrite;
  feedback: Feedback;
  /** Whether `feedback` is about a change made in another pane, as the form of a new rule. */
  moved: boolean;
  deleted: () => void;
  setting: ReturnType<typeof useRuleSettings>;
};

const Controls = ({ rule, sample, children, write, deleted, setting, ...last }: ControlsProps): ReactNode => {
  const { id } = rule;
  const held = heldOf(rule, setting.read);
  const { entry, keeper } = held;
  const { control, asked, back, change } = useRuleChange(id, write);
  const hasForm = rule.provider === 'own' && entry !== undefined;
  const said = (
    <Said {...last}>
      <FailedAnswer {...setting.settings} />
    </Said>
  );
  const make = (next: Omit<RuleChange, 'id'>): void => {
    if (write.sending) return;
    back();
    change(next);
  };
  return (
    <>
      <Head
        rule={rule}
        held={held}
        control={control}
        change={change}
        reset={() => make({ value: null, change: 'reset' })}
        deleted={deleted}
      />
      {/* The form of an own rule holds the line beside its Save. */}
      {!hasForm && said}
      {keeper !== undefined && <Text size="sm">{text('ui.guards.kept', { scope: keeper })}</Text>}
      <Overridden settingKey={`guard.rules.${id}`} />
      <div className="guards-details" data-asked={asked !== null || undefined}>
        <Stack gap="sm">
          {rule.provider !== 'own' && <BuiltIn rule={rule} held={held} write={write} change={change} />}
          {hasForm && <OwnForm rule={rule} held={held} write={write} change={change} said={said} />}
          {children}
        </Stack>
        {asked !== null && (
          <div ref={toTopOfPane}>
            <Sure kind={asked.kind} rule={rule} sample={sample} cancel={back} confirm={() => make(asked.change)} />
          </div>
        )}
      </div>
    </>
  );
};

type PaneProps = { client: Api; guard: GuardList };

/**
 * The controls of a rule, which write the user config, over the rule's details as `children`; or why it has none. A change that
 * loosens the guard asks first, in the place of the details, so nothing moves. `done` is what the pane before this one did to it.
 */
export const GuardSwitch = ({
  client,
  guard,
  done,
  children,
  ...shown
}: PaneProps & Pick<ControlsProps, 'rule' | 'sample' | 'children' | 'deleted'> & { done: Feedback }): ReactNode => {
  const setting = useRuleSettings(client);
  const write = useRuleWrite(client);
  const by = fixedBy(guard, shown.rule);
  const last = feedbackOf(write);
  const feedback = last ?? done;
  if (by === null)
    return (
      <Controls {...shown} setting={setting} write={write} feedback={feedback} moved={done !== null && last === null}>
        {children}
      </Controls>
    );
  return (
    <Stack gap="sm">
      <Text size="sm">{text('ui.guards.fixed', { by })}</Text>
      {/* What the last write came to, where the read after it took the switch and its focus away. */}
      {feedback !== null && <Said feedback={feedback} moved />}
      {children}
    </Stack>
  );
};

/** The form of a rule still to be added; `added` is called with its id once the list holds it. */
export const NewRule = ({ client, guard, added }: PaneProps & { added: (id: string) => void }): ReactNode => {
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
    <Stack ref={pane} gap="sm">
      <Title order={2} size="h5">
        {text('ui.guards.add')}
      </Title>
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
  );
};
