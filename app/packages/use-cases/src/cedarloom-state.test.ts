import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cedarloomState } from './cedarloom-state.ts';

describe('cedarloomState', () => {
  it('takes an absolute CEDARLOOM_STATE_DIR first, then an absolute XDG_STATE_HOME, then the home folder', () => {
    expect(cedarloomState({ CEDARLOOM_STATE_DIR: '/state', XDG_STATE_HOME: '/xdg' }, '/home/u')).toBe('/state');
    expect(cedarloomState({ XDG_STATE_HOME: '/xdg' }, '/home/u')).toBe(join('/xdg', 'cedarloom'));
    expect(cedarloomState({}, '/home/u')).toBe(join('/home/u', '.local', 'state', 'cedarloom'));
  });

  it('ignores an empty or relative CEDARLOOM_STATE_DIR, as the plugin does', () => {
    expect(cedarloomState({ CEDARLOOM_STATE_DIR: '', XDG_STATE_HOME: '/xdg' }, '/home/u')).toBe(
      join('/xdg', 'cedarloom'),
    );
    expect(cedarloomState({ CEDARLOOM_STATE_DIR: 'state' }, '/home/u')).toBe(
      join('/home/u', '.local', 'state', 'cedarloom'),
    );
  });
});
