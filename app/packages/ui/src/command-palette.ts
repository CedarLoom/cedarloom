import type { ReactNode } from 'react';

/** One entry in the command palette: either an internal action or an external link opened in a new tab. */
export interface PaletteCommand {
  id: string;
  label: string;
  group: string;
  keywords?: string | undefined;
  icon: ReactNode;
  href?: string | undefined;
  run?: (() => void) | undefined;
}

/** Filters palette commands by case-insensitive substring match against label, group and keywords. */
export const filterCommands = (commands: readonly PaletteCommand[], query: string): PaletteCommand[] => {
  const needle = query.trim().toLowerCase();
  if (needle === '') return [...commands];
  return commands.filter(({ label, group, keywords }) =>
    `${label} ${group} ${keywords ?? ''}`.toLowerCase().includes(needle),
  );
};
