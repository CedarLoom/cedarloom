import { ConfigScope } from '@cedarloom/core';
import { Radio, Stack } from '@mantine/core';
import type { ReactNode } from 'react';
import { text } from './message.ts';

// The reason a scope cannot be picked here, or null.
const unavailable = (repo: string | null, projectHere: boolean, scope: ConfigScope): string | null => {
  if (scope === 'local' && repo === null) return 'no_repo';
  if (scope === 'project' && !projectHere) return 'not_top';
  return null;
};

/** Config layer radio group (`user`, `local`, `project`), disabling layers unavailable in the current directory. */
export const ScopePick = ({
  repo,
  projectHere,
  scope,
  pick,
  label = text('ui.settings.scopes'),
}: {
  repo: string | null;
  projectHere: boolean;
  scope: ConfigScope;
  pick: (scope: ConfigScope) => void;
  label?: string;
}): ReactNode => (
  <Radio.Group<ConfigScope> label={label} value={scope} onChange={pick}>
    <Stack gap="xs" mt="xs">
      {ConfigScope.options.map((option) => {
        const reason = unavailable(repo, projectHere, option);
        return (
          <Radio
            key={option}
            value={option}
            label={text('ui.feature.scope', { scope: option })}
            disabled={reason !== null}
            description={reason === null ? undefined : text('ui.settings.unavailable', { reason })}
          />
        );
      })}
    </Stack>
  </Radio.Group>
);
