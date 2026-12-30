import { type Code, languageOf, messageText, type Params } from '@cedarloom/core';
import coreGerman from '@cedarloom/core/messages/de.json' with { type: 'json' };
import core from '@cedarloom/core/messages/en.json' with { type: 'json' };
import type { MessagePlaceholders } from './messages/catalog.ts';
import ownGerman from './messages/de.json' with { type: 'json' };
import own from './messages/en.json' with { type: 'json' };

/** The catalog language the browser prefers most, else English. */
export const language = languageOf(navigator.languages);

const english = { ...core.messages, ...own.messages };
const german = { ...coreGerman.messages, ...ownGerman.messages };
const [catalog, other] = language === 'de' ? [german, english] : [english, german];

/** The text of a code of core/messages or a message of the ui catalog in the page's language, with its parameters filled in. */
export const text = (id: Code | keyof MessagePlaceholders, params: Params = {}): string =>
  // A value that ends in a period, as "Std." does, ends the sentence it closes.
  messageText(catalog, id, params).replace(/(?<![./])\.\.(?=\s|$)/g, '.');

/** As `text`, in the language the page does not show, by which the search finds a name too. */
export const otherText = (id: Code | keyof MessagePlaceholders, params: Params = {}): string =>
  messageText(other, id, params);
