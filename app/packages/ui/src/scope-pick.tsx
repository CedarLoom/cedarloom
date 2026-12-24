import { ConfigScope } from '@cedarloom/core';
import { Radio, Stack } from '@mantine/core';
import type { ReactNode } from 'react';
import { text } from './message.ts';

/** The config layer picker (`user`, `owner`, `local`, `project`); without a repository every layer but `user` is off and says why. */
export const ScopePick = ({
  repo,
  scope,
  pick,
  label,
}: {
  repo: string | null;
  scope: ConfigScope;
  pick: (scope: ConfigScope) => void;
  label: string;
}): ReactNode => (
  <Radio.Group<ConfigScope> label={label} value={scope} onChange={pick}>
    <Stack gap="xs" mt="xs">
      {ConfigScope.options.map((option) => {
        const off = option !== 'user' && repo === null;
        return (
          <Radio
            key={option}
            value={option}
            label={text('ui.feature.scope', { scope: option })}
            disabled={off}
            description={off ? text('ui.settings.unavailable') : undefined}
          />
        );
      })}
    </Stack>
  </Radio.Group>
);
