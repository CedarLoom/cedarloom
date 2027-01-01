import { VisuallyHidden } from '@mantine/core';
import { TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { dataOf, useAnswer } from './load.tsx';
import { text } from './message.ts';
import { TopChip } from './top-chip.tsx';
import { settingIn } from './settings-topics.ts';

/**
 * While CedarLoom asks the owner nothing, a chip that says so, linking to the setting. Every other level still asks, so it
 * shows none.
 */
export const FullBanner = ({ client }: { client: Api }): ReactNode =>
  dataOf(useAnswer(['thresholds'], () => client.GET('/api/thresholds')).answered)?.full === true ? (
    <TopChip
      tone="warn"
      mark={<TriangleAlert size={14} strokeWidth={2.25} aria-hidden />}
      label={text('ui.full')}
      tip={text('ui.full.detail')}
      link={settingIn('autonomy.level', undefined)}
    >
      <VisuallyHidden>{text('ui.full.detail')}</VisuallyHidden>
    </TopChip>
  ) : null;
