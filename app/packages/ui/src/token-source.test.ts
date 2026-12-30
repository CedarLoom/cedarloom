import { expect, it } from 'vitest';
import { NO_TOKEN, tokenDraftOf, tokenDraftValue, type TokenForms } from './token-source.ts';

it.each([
  { file: '/old', label: 'keep' },
  { command: ['/bin/print'], label: 'keep' },
  { app: { client: 'Iv1', key: { file: '/key' }, label: 'keep' } },
  { app: { client: 'Iv1', key: { file: '/key', label: 'keep' } } },
  { app: { client: 'Iv1', key: { file: '/key' }, approve: 'yes' } },
])('a source with a key the fields do not show is not edited in them, as a save would drop it: %j', (source) => {
  expect(tokenDraftOf(source)).toBeNull();
});

it('an app keeps its approval when another of its fields is saved', () => {
  const key: TokenForms = { file: { type: 'string' }, command: { type: 'array' }, app: null, endpoint: null };
  const forms = { ...key, app: { client: { type: 'string' as const }, key, approve: { type: 'boolean' as const } } };
  const held = tokenDraftOf({ app: { client: 'Iv1', key: { file: '/key' }, approve: true } }) ?? NO_TOKEN;
  const value = { app: { client: 'Iv2', key: { file: '/key' }, approve: true } };
  expect(tokenDraftValue(forms, { ...held, client: 'Iv2' })).toEqual(value);
});
