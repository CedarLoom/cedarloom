import type { ConfigScope, GuardList, JsonValue, SettingsRead } from '@cedarloom/core';
import { Alert, Button, Group, Stack, Switch, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, use, useRef, useState } from 'react';
import type { Api } from './api.ts';
import { CloneContext, useConfigClone } from './config-clone.ts';
import { ConfirmBox } from './confirm-box.tsx';
import { type Feedback, FeedbackLine } from './feedback-line.tsx';
import { dataOf, FailedAnswer, focusedInPlace, useAnswer } from './load.tsx';
import { text } from './message.ts';
import { Overridden } from './overridden.tsx';
import { Refused, useRequest } from './request.ts';
import { saveSetting } from './settings-form.tsx';
import { valueAt } from './setting-rows.ts';

type Rule = GuardList['rules'][number];

const pathOf = (id: string): string[] => ['guard', 'rules', id];

/**
 * Why the page switches no rule: the rule guards the guard itself, it is the owner's or the repository's own, whose entry a reset would remove,
 * an administrator's lock decides or a config file is refused; else null.
 */
export const fixedBy = ({ lock, warnings }: GuardList, { state, provider, layer }: Rule): string | null => {
  if (state === 'locked') return 'rule';
  if (provider === 'own') return layer === 'project' ? 'repository' : 'own';
  // Beside a lock, one with a fault too, only its own settings switch a rule off.
  if (lock.some((one) => one.state !== 'none')) return 'lock';
  return warnings.length > 0 ? 'config' : null;
};

// The last of the scopes over the user config's top level that keeps the rule on; none may switch one off.
const keeperOf = ({ values }: SettingsRead, id: string): ConfigScope | undefined =>
  (['owner', 'local', 'project'] as const).findLast(
    (scope) => valueAt(values[scope], [...pathOf(id), 'enabled']) === true,
  );

// What the user config holds for the rule and which other scope keeps it on, once the settings are read.
const useRuleSetting = (client: Api, id: string) => {
  const { key, query } = useConfigClone('settings');
  const settings = useAnswer(key, () => client.GET('/api/settings', { params: { query } }));
  const read = dataOf(settings.answered);
  if (read === null) return { settings, isRead: false, entry: undefined, keeper: undefined };
  return { settings, isRead: true, entry: valueAt(read.values.user, pathOf(id)), keeper: keeperOf(read, id) };
};

// Switches the rule on or off at the user config's top level, which holds `entry` for it, or removes that entry with null, then
// reads the rules and the test's answer again.
const useRuleWrite = (client: Api, id: string, entry: JsonValue | undefined) => {
  const queries = useQueryClient();
  const clone = use(CloneContext);
  return useRequest(async (on: boolean | null) => {
    // A new entry is written whole, one the config holds by its key.
    const change =
      on !== null && entry !== undefined
        ? { path: [...pathOf(id), 'enabled'], value: on }
        : { path: pathOf(id), value: on === null ? null : { enabled: on } };
    let saved = false;
    try {
      const failed = await saveSetting(client, queries, { ...change, scope: 'user' }, clone);
      if (failed !== null) throw new Refused(failed);
      saved = true;
      return { on };
    } finally {
      // A write that failed, or whose answer never came, may still have changed the file.
      const stale = ['guard', 'guard-test', ...(saved ? [] : ['settings'])];
      await Promise.all(stale.map((key) => queries.invalidateQueries({ queryKey: [key] })));
    }
  });
};

const feedbackOf = ({ sending, error, data }: ReturnType<typeof useRuleWrite>): Feedback => {
  if (sending) return { tone: 'info', message: text('ui.guards.saving') };
  if (error !== null) return { tone: 'bad', message: error };
  return data === undefined ? null : { tone: 'ok', message: text('ui.guards.saved', { on: String(data.on) }) };
};

// Scrolls the pane of the open rule, and not the page, until `node` is at its top; on a narrow window, where the pane does not
// scroll by itself, the page as far as `node` needs.
const toTopOfPane = (node: HTMLElement | null): void => {
  const pane = node?.closest('.guards-rule');
  if (!node || !pane) return;
  if (getComputedStyle(pane).overflowY === 'auto')
    pane.scrollBy({ top: node.getBoundingClientRect().top - pane.getBoundingClientRect().top });
  else node.scrollIntoView({ block: 'nearest' });
};

// What passes once the rule is off, with the calls it refuses now as `examples`.
const AskOff = ({
  rule: {
    id,
    description,
    examples: { when },
  },
  examples,
  confirm,
  cancel,
}: {
  rule: Rule;
  examples: ReactNode;
  confirm: () => void;
  cancel: () => void;
}): ReactNode => (
  <ConfirmBox
    label={text('ui.guards.off')}
    prompt={text('ui.guards.off.ask', { description })}
    sending={false}
    danger
    inPlace
    confirmLabel={text('ui.guards.off')}
    onConfirm={confirm}
    onCancel={cancel}
  >
    {/* The rules whose match is what the guard cannot read. */}
    {id.endsWith('-unread') && (
      <Alert color="red" title={text('ui.guards.off.unread')}>
        {text('ui.guards.off.unread.why')}
      </Alert>
    )}
    {examples}
    {when !== null && <Text size="sm">{text('ui.guards.when', { when })}</Text>}
  </ConfirmBox>
);

type SwitchProps = { client: Api; rule: Rule; examples: ReactNode; children: ReactNode };

// Focuses `node` where the switch that had the focus is gone, and takes it from no other field.
const focusedIfLost = (node: HTMLElement | null): void => {
  if (document.activeElement === document.body) focusedInPlace(node);
};

type RuleSwitchProps = Omit<SwitchProps, 'client'> & {
  setting: ReturnType<typeof useRuleSetting>;
  write: ReturnType<typeof useRuleWrite>;
};

const RuleSwitch = ({ rule, setting, write, examples, children }: RuleSwitchProps): ReactNode => {
  const { id } = rule;
  const { settings, isRead, entry, keeper } = setting;
  const [asked, setAsked] = useState(false);
  const control = useRef<HTMLInputElement>(null);
  // Reset and the question's buttons go once pressed, and the focus with them.
  const back = (): void => {
    setAsked(false);
    // The pane first: the page then scrolls to the switch only on a narrow window, where the pane does not scroll by itself.
    control.current?.closest('.guards-rule')?.scrollTo({ top: 0 });
    control.current?.focus();
  };
  const send = (on: boolean | null): void => {
    if (write.sending) return;
    back();
    void write.send(on);
  };
  return (
    <>
      <Group justify="space-between" wrap="nowrap">
        <Switch
          ref={control}
          label={text('ui.guards.switch')}
          checked={isRead ? valueAt(entry, ['enabled']) !== false : rule.state !== 'off'}
          disabled={!isRead}
          onChange={({ currentTarget: { checked } }) => (checked ? send(true) : setAsked(!write.sending))}
        />
        <Button size="compact-xs" variant="default" disabled={entry === undefined} onClick={() => send(null)}>
          {text('ui.guards.reset')}
        </Button>
      </Group>
      <section className="guards-said" tabIndex={0} aria-label={text('ui.guards.said')}>
        <FeedbackLine feedback={feedbackOf(write)} />
        <FailedAnswer {...settings} />
      </section>
      {keeper !== undefined && <Text size="sm">{text('ui.guards.kept', { scope: keeper })}</Text>}
      <Overridden settingKey={pathOf(id).join('.')} />
      <div className="guards-details" data-asked={asked || undefined}>
        <div>{children}</div>
        {asked && (
          <div ref={toTopOfPane}>
            <AskOff rule={rule} examples={examples} confirm={() => send(false)} cancel={back} />
          </div>
        )}
      </div>
    </>
  );
};

/**
 * The rule's switch and its reset, which write the user config, over the rule's details as `children`; or why it has none.
 * Switching it off asks first, in the place of the details, so nothing moves.
 */
export const GuardSwitch = ({ client, guard, ...shown }: SwitchProps & { guard: GuardList }): ReactNode => {
  const { id } = shown.rule;
  const setting = useRuleSetting(client, id);
  const write = useRuleWrite(client, id, setting.entry);
  const by = fixedBy(guard, shown.rule);
  if (by === null) return <RuleSwitch {...shown} setting={setting} write={write} />;
  const feedback = feedbackOf(write);
  return (
    <Stack gap="sm">
      <Text size="sm">{text('ui.guards.fixed', { by })}</Text>
      {/* What the last write came to, where the read after it took the switch and its focus away. */}
      {feedback !== null && (
        <section ref={focusedIfLost} className="guards-said" tabIndex={0} aria-label={text('ui.guards.said')}>
          <FeedbackLine feedback={feedback} />
        </section>
      )}
      {shown.children}
    </Stack>
  );
};
