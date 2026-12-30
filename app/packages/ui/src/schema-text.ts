// The names, sentences and units of the config schema in German. The message catalogs hold each under `ui.schema.*`,
// found by its English text, so a text the schema changed shows the schema's own again.
import { messageText } from '@cedarloom/core';
import { language } from './message.ts';
import german from './messages/de.json' with { type: 'json' };
import english from './messages/en.json' with { type: 'json' };

const pairs = Object.keys(english.messages)
  .filter((id) => id.startsWith('ui.schema.'))
  .map((id) => [messageText(english.messages, id, {}), messageText(german.messages, id, {})] as const);

/** The German text of each English one of the schema. */
export const germanOf: ReadonlyMap<string, string> = new Map(pairs);
const englishOf = new Map(pairs.map(([en, de]) => [de, en]));

/** A schema text in the other language, undefined for one the catalogs do not hold. */
export const otherName = (text: string): string | undefined => germanOf.get(text) ?? englishOf.get(text);

/** `schema` with every title and description the catalogs hold in German. */
export const inGerman = <T>(schema: T): T => {
  const translated: T = JSON.parse(JSON.stringify(schema), (key, value: unknown) =>
    (key === 'title' || key === 'description') && typeof value === 'string' ? (germanOf.get(value) ?? value) : value,
  );
  return translated;
};

/** A name core takes from the schema, such as an action's, in the page's language. */
export const shownName = (name: string): string => (language === 'de' ? (germanOf.get(name) ?? name) : name);
