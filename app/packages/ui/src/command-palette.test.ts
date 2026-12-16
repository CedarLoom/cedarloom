import { describe, expect, it } from 'vitest';
import { filterCommands, type PaletteCommand } from './command-palette.ts';

const commands: PaletteCommand[] = [
  { id: 'view:/', label: 'Home', group: 'View', icon: null },
  { id: 'view:/board', label: 'Board', group: 'View', icon: null },
  {
    id: 'action:bug',
    label: 'Report a bug',
    group: 'GitHub',
    keywords: 'issue feedback github',
    icon: null,
    href: 'https://github.com/CedarLoom/app/issues/new?template=bug.md',
  },
];

describe('filterCommands', () => {
  it('returns all commands when the query is blank', () => {
    expect(filterCommands(commands, '   ').map(({ id }) => id)).toEqual(['view:/', 'view:/board', 'action:bug']);
  });

  it('matches case-insensitively across label, group and keywords', () => {
    expect(filterCommands(commands, 'BUG').map(({ id }) => id)).toEqual(['action:bug']);
    expect(filterCommands(commands, 'feedback').map(({ id }) => id)).toEqual(['action:bug']);
    expect(filterCommands(commands, 'view').map(({ id }) => id)).toEqual(['view:/', 'view:/board']);
  });

  it('returns empty when nothing matches', () => {
    expect(filterCommands(commands, 'nonexistent')).toEqual([]);
  });
});
