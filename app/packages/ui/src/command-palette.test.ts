import { describe, expect, it } from 'vitest';
import { type PaletteCommand, type PaletteSection, paletteSections } from './command-palette.ts';

const command = (id: string, group: string, kind: PaletteCommand['kind'] = 'view'): PaletteCommand => ({
  id,
  label: id,
  group,
  kind,
  icon: null,
});

const views = ['home', 'inbox', 'board', 'changes', 'tasks', 'cost'].map((id) => command(id, 'View'));
const theme = command('theme', 'Actions', 'action');
const commands = [...views, theme, command('bug', 'GitHub', 'action'), command('acme/app#7', 'Pull requests', 'issue')];

const shown = (sections: PaletteSection[]) =>
  sections.map(({ title, rows }) => [
    title,
    rows.map((row) => ('command' in row ? row.command.id : `+${String(row.count)}`)),
  ]);

const sections = (query: string, expanded: string[] = [], suggested: PaletteCommand[] = []) =>
  shown(
    paletteSections({
      commands,
      query,
      suggested,
      suggestedTitle: 'Suggested',
      expanded: new Set(expanded),
      picks: {},
      now: 0,
    }),
  );

describe('paletteSections', () => {
  it('shows the suggested entries, then each group with its first four and a row for the rest', () => {
    expect(sections('', [], [theme])).toEqual([
      ['Suggested', ['theme']],
      ['View', ['home', 'inbox', 'board', 'changes', '+6']],
      ['Actions', ['theme']],
      ['GitHub', ['bug']],
      ['Pull requests', ['acme/app#7']],
    ]);
  });

  it('shows a whole group once expanded', () => {
    expect(sections('', ['View'])[0]).toEqual(['View', ['home', 'inbox', 'board', 'changes', 'tasks', 'cost']]);
  });

  it('narrows to actions after >, with or without a search', () => {
    expect(sections('>')).toEqual([
      ['Actions', ['theme']],
      ['GitHub', ['bug']],
    ]);
    expect(sections('> bg')).toEqual([[null, ['bug']]]);
  });

  it('narrows to pull requests and issues after #', () => {
    expect(sections('#')).toEqual([['Pull requests', ['acme/app#7']]]);
    expect(sections('# 7')).toEqual([[null, ['acme/app#7']]]);
    expect(sections('# bug')).toEqual([[null, []]]);
  });

  it('ranks a search as one untitled list', () => {
    expect(sections('ho')).toEqual([[null, ['home']]]);
  });
});
