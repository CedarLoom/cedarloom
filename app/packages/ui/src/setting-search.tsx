import { TextInput } from '@mantine/core';
import type { ReactNode } from 'react';
import { text } from './message.ts';

/** The search over settings by title, key or description. */
export const SettingSearch = ({ query, search }: { query: string; search: (query: string) => void }): ReactNode => (
  <TextInput
    label={text('ui.settings.search')}
    placeholder={text('ui.settings.search-placeholder')}
    size="xs"
    w="100%"
    maw={320}
    value={query}
    onChange={(event) => search(event.currentTarget.value)}
  />
);
