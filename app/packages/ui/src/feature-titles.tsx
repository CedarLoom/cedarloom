import { createContext } from 'react';
import { text } from './message.ts';

/** The title of each setting by its key, which names a feature and its parts. */
export type Titles = ReadonlyMap<string, string | undefined>;
export const TitlesContext = createContext<Titles>(new Map());

export const idPart = (key: string): string => key.replace(/[^A-Za-z0-9]/g, '_');

/** The title of a part; the schema titles the switch of every trigger alike, so a trigger has one of its own. */
export const partTitle = (titles: Titles, key: string): string =>
  (key.startsWith('flow.triggers.') ? undefined : titles.get(key)) ??
  text('ui.settings.part-title', { part: idPart(key) });
