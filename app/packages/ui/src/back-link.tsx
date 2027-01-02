import { actionTitles, isComment, type JsonValue } from '@cedarloom/core';
import { Anchor, Tooltip } from '@mantine/core';
import type { ReactNode, Ref } from 'react';
import { text } from './message.ts';
import { shownName } from './schema-text.ts';
import type { Back } from './setting-rows.ts';
import { FOCUS_TOO } from './usage-lines.tsx';

/** A value as a reader reads it: a switch as on or off, a list by its items, anything else as its config writes it. */
export const valueText = (value: JsonValue): string => {
  if (typeof value === 'boolean') return text('ui.project.switch', { on: String(value) });
  if (value === null || (typeof value === 'object' && Object.keys(value).length === 0))
    return text('ui.project.nothing');
  if (Array.isArray(value) && value.every((item) => typeof item === 'string')) return value.join(', ');
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
};

/** Guard rules by how many of cedarloom's a config changes and how many of its own it holds. */
export const guardRulesText = (value: JsonValue | undefined): string => {
  const ids = Object.keys(value ?? {}).filter((id) => !isComment(id));
  const own = ids.filter((id) => id.startsWith('custom-')).length;
  return text('ui.settings.guard-rules', { changed: ids.length - own, own });
};

/** Whether the setting `name` is the risk class from which a ticket waits for the owner's yes. */
export const isPlans = (name: string): boolean => `.${name}`.endsWith('.autonomy.approvePlans');

/** That class as the choice reads it. */
export const plansText = (from: JsonValue): string =>
  text('ui.autonomy.plans', { from: typeof from === 'string' ? from : JSON.stringify(from) });

/** The value of the setting `name`: the class of approved plans as its choice, a worker cap of auto in words, actions by the names of those it sets, guard rules by their number, any other as valueText reads it. */
export const settingText = (name: string, value: JsonValue): string => {
  if (`.${name}`.endsWith('.autonomy.actions')) return valueText(actionTitles(value).map(shownName));
  if (name === 'guard.rules') return guardRulesText(value);
  if (isPlans(name)) return plansText(value);
  return value === 'auto' && name.split('.').at(-1) === 'maxWorkers' ? text('ui.project.automatic') : valueText(value);
};

/** The link that takes the value of `name` out of a config, named by `back`, the value that then applies. */
export const BackLink = ({
  name,
  back,
  disabled,
  onClick,
  ref,
}: {
  name: string;
  back: Back;
  disabled: boolean;
  onClick: () => void;
  ref?: Ref<HTMLButtonElement> | undefined;
}): ReactNode => {
  const applies = back.value === undefined ? '' : settingText(name, back.value);
  // A value of several parts, or a long one, is told by the tooltip alone.
  const short = applies !== '' && applies.length <= 32 && !applies.startsWith('{');
  const unnamed = back.origin === 'default' ? 'default' : 'inherited';
  const kind = short ? 'value' : unnamed;
  const label = text('ui.setting.back', { kind, value: applies });
  return (
    <Tooltip
      label={text('ui.setting.back.about', { known: String(applies !== ''), value: applies })}
      multiline
      maw={320}
      events={FOCUS_TOO}
    >
      <Anchor
        ref={ref}
        component="button"
        type="button"
        size="xs"
        // A 24 px target, so the status line may stand right under it; the margin keeps the row's height.
        py={4}
        my={-4}
        aria-label={`${label}: ${name}`}
        disabled={disabled}
        onClick={onClick}
      >
        {label}
      </Anchor>
    </Tooltip>
  );
};
