import { VisuallyHidden } from '@mantine/core';
import { TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { dataOf, useAnswer } from './load.tsx';
import { text } from './message.ts';
import { TopChip } from './top-chip.tsx';

// The config may change while the app is open; a minute keeps the chip current.
const REFRESH_MS = 60_000;

/**
 * While CedarLoom asks the owner nothing, a chip that says so, linking to the setting. Every other level still asks, so it
 * shows none.
 */
export const NeverBanner = ({ client }: { client: Api }): ReactNode =>
  dataOf(useAnswer(['needsHumanNever'], () => client.GET('/api/needs-human-never'), REFRESH_MS).answered)?.never ===
  true ? (
    <TopChip
      tone="warn"
      mark={<TriangleAlert size={14} strokeWidth={2.25} aria-hidden />}
      label={text('ui.never')}
      tip={text('ui.never.detail')}
      link={{ to: '/settings', search: { key: 'autonomy.level' } }}
    >
      <VisuallyHidden>{text('ui.never.detail')}</VisuallyHidden>
    </TopChip>
  ) : null;
