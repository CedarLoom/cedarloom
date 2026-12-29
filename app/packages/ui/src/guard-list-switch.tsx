import type { GuardList } from '@cedarloom/core';
import { Group, Switch, Text, VisuallyHidden } from '@mantine/core';
import { useNavigate } from '@tanstack/react-router';
import { Lock } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { ResultLine } from './said.tsx';
import { InNote, useLost } from './frame.tsx';
import { fixedBy, layerOf } from './guard-pane.tsx';
import { heldOf } from './guard-switch.tsx';
import { feedbackOf, type Rule, switchedOn, useRuleSettings, useRuleWrite } from './guard-write.ts';
import { text } from './message.ts';
import type { GuardsSearch } from './view-search.ts';

const LockedBy = ({ by }: { by: string }): ReactNode => (
  <>
    <Lock size={14} aria-hidden className="guard-lock" />
    <VisuallyHidden>{text('ui.guards.fixed', { by })}</VisuallyHidden>
  </>
);

/**
 * The switches of the listed rules, by the function that draws one, and the line on what the last one did. On is written at
 * once; off opens the rule with its question, which `asked` is told of. A rule the page may not change has its switch off limits and a lock.
 */
export const useListSwitches = (
  client: Api,
  guard: GuardList,
  search: GuardsSearch,
  asked: (rule: Rule) => void,
): { switchOf: (rule: Rule) => ReactNode; said: ReactNode } => {
  const navigate = useNavigate();
  const { read } = useRuleSettings(client);
  const write = useRuleWrite(client);
  const lost = useLost();
  const feedback = feedbackOf(write);
  const turn = (rule: Rule, on: boolean): void => {
    if (on) void write.send({ id: rule.id, ...switchedOn(heldOf(rule, read).entry), change: 'on' });
    else {
      asked(rule);
      void navigate({
        to: '.',
        search: (previous) => ({ ...search, tab: previous.tab, rule: rule.id, layer: layerOf(rule) }),
        resetScroll: false,
      });
    }
  };
  return {
    switchOf: (rule) => {
      const by = fixedBy(guard, rule);
      const { isOn, isPassed } = heldOf(rule, read);
      return (
        <Group gap="xs" wrap="nowrap">
          <Switch
            aria-label={rule.id}
            checked={by === null ? isOn : rule.state !== 'off'}
            disabled={by !== null || read === null || isPassed || lost || write.sending}
            onChange={({ currentTarget: { checked } }) => turn(rule, checked)}
          />
          <Text size="sm">{text('ui.guards.state', { state: rule.state })}</Text>
          {by !== null && <LockedBy by={by} />}
        </Group>
      );
    },
    said: feedback !== null && (
      <InNote>
        <ResultLine result={{ ...feedback, message: `${write.variables?.id ?? ''}: ${feedback.message}` }} />
      </InNote>
    ),
  };
};
