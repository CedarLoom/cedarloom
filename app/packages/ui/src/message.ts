import { type Code, languageOf, messageText, type Params } from '@cedarloom/core';
import coreGerman from '@cedarloom/core/messages/de.json' with { type: 'json' };
import core from '@cedarloom/core/messages/en.json' with { type: 'json' };
import type { MessagePlaceholders } from './messages/catalog.ts';
import ownGerman from './messages/de.json' with { type: 'json' };
import own from './messages/en.json' with { type: 'json' };

/** The catalog language the browser prefers most, else English. */
export const language = languageOf(navigator.languages);

const catalog =
  language === 'de' ? { ...coreGerman.messages, ...ownGerman.messages } : { ...core.messages, ...own.messages };

/** The text of a code of core/messages or a message of the ui catalog in the page's language, with its parameters filled in. */
export const text = (id: Code | keyof MessagePlaceholders, params: Params = {}): string =>
  messageText(catalog, id, params);
