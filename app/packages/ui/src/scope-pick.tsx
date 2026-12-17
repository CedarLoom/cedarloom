import { ConfigScope } from '@cedarloom/core';
import { Radio, Stack } from '@mantine/core';
import type { ReactNode } from 'react';
import { text } from './message.ts';

/** Config layer radio group (`user`, `local`, `project`), disabling the local and project layers without a repository. */
export const ScopePick = ({
  repo,
  scope,
  pick,
  label = text('ui.settings.scopes'),
}: {
  repo: string | null;
  scope: ConfigScope;
  pick: (scope: ConfigScope) => void;
  label?: string;
}): ReactNode => (
  <Radio.Group<ConfigScope> label={label} value={scope} onChange={pick}>
    <Stack gap="xs" mt="xs">
      {ConfigScope.options.map((option) => {
        const unavailable = option !== 'user' && repo === null;
        return (
          <Radio
            key={option}
            value={option}
            label={text('ui.feature.scope', { scope: option })}
            disabled={unavailable}
            description={unavailable ? text('ui.settings.unavailable') : undefined}
          />
        );
      })}
    </Stack>
  </Radio.Group>
);
