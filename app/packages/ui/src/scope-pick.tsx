import { ConfigScope } from '@cedarloom/core';
import { Radio, Stack } from '@mantine/core';
import type { ReactNode } from 'react';
import { text } from './message.ts';

/**
 * The one config layer picker (`user`, `owner`, `local`, `project`). A layer that `refusal` gives a reason for is off and
 * says why, by default every layer but `user` without a repository; `locked` holds all of them, as while a change is sent.
 */
export const ScopePick = ({
  repo = null,
  scope,
  pick,
  label = text('ui.settings.scopes'),
  refusal = (option) => (option !== 'user' && repo === null ? text('ui.settings.unavailable') : null),
  locked = false,
}: {
  repo?: string | null;
  scope: ConfigScope | null;
  pick: (scope: ConfigScope) => void;
  label?: string;
  refusal?: (scope: ConfigScope) => string | null;
  locked?: boolean;
}): ReactNode => (
  <Radio.Group<ConfigScope> label={label} value={scope} onChange={pick}>
    <Stack gap="xs" mt="xs">
      {ConfigScope.options.map((option) => {
        const reason = refusal(option);
        return (
          <Radio
            key={option}
            value={option}
            label={text('ui.feature.scope', { scope: option })}
            disabled={reason !== null || locked}
            description={reason ?? undefined}
          />
        );
      })}
    </Stack>
  </Radio.Group>
);
