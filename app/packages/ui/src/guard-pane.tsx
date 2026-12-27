import type { GuardList } from '@cedarloom/core';
import { Text } from '@mantine/core';
import type { ReactNode } from 'react';
import { type Feedback, FeedbackLine } from './feedback-line.tsx';
import { SidePane } from './frame.tsx';
import type { Rule } from './guard-write.ts';
import { focusedInPlace } from './load.tsx';
import { text } from './message.ts';

type Named = Pick<Rule, 'id' | 'origin'>;

/** The layer in the address of a rule: the one an own rule is written in, as only of those two may have one id. */
export const layerOf = ({ origin }: Named): string | undefined => origin ?? undefined;

/** Names one row of the list: a built-in rule by its id, whose layer changes with its switch. */
export const keyOf = (rule: Named): string => [rule.id, layerOf(rule)].join(' ');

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

/** A text of the rule, which a project config words as the repository's and not as the owner's. */
export const RuleWords = ({ rule, children }: { rule: Named; children: ReactNode }): ReactNode => (
  <Text size="sm">
    {layerOf(rule) === 'project' && (
      <Text span size="xs" c="dimmed">
        {text('ui.guards.words')}{' '}
      </Text>
    )}
    {children}
  </Text>
);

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

/** The side column of one rule, or of a new one, `foot` with what can be done to it. The focus goes in, so Escape closes it. */
export const GuardPane = ({
  title,
  close,
  foot,
  footKey,
  children,
}: {
  title: string;
  close: () => void;
  foot?: ReactNode;
  footKey?: string | null;
  children: ReactNode;
}): ReactNode => (
  <SidePane title={title} onClose={close} foot={foot} footKey={footKey ?? null}>
    <div className="guard-pane" tabIndex={-1} ref={focusedInPlace}>
      {children}
    </div>
  </SidePane>
);
