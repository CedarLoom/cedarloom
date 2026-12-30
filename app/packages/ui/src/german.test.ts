import { expect, it } from 'vitest';
import core from '../../core/src/messages/de.json' with { type: 'json' };
import own from './messages/de.json' with { type: 'json' };

it('no German text addresses its reader informally', () => {
  const informal = Object.entries({ ...core.messages, ...own.messages })
    .filter(([, message]) => /(?<![\p{L}/.-])(du|dir|dich|dein\p{L}*)(?![\p{L}/-])/iu.test(JSON.stringify(message)))
    .map(([id]) => id);
  expect(informal).toEqual([]);
});
