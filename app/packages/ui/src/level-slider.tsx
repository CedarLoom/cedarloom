import { isBuiltInLevel, type SettingField } from '@cedarloom/core';
import type { ReactNode } from 'react';
import { text } from './message.ts';
import { StopSlider } from './stop-slider.tsx';

/** Whether a setting is the level of autonomy of a config or an owners or repos entry. */
export const isLevel = ({ path }: Pick<SettingField, 'path'>): boolean =>
  path.at(-2) === 'autonomy' && path.at(-1) === 'level';

const stopOf = (level: string) => ({ value: level, label: text('ui.autonomy.level', { level }) });

/** The levels of autonomy as a slider, the strictest first, with one's own levels, which have no place in that order, below it. */
export const LevelSlider = ({
  levels,
  ...slider
}: Omit<Parameters<typeof StopSlider>[0], 'stops' | 'apart'> & { levels: readonly string[] }): ReactNode => (
  <StopSlider
    {...slider}
    stops={levels.filter(isBuiltInLevel).map(stopOf)}
    apart={levels.filter((level) => !isBuiltInLevel(level)).map(stopOf)}
  />
);
