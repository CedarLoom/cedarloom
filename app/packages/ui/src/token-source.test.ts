import { expect, it } from 'vitest';
import { tokenDraftOf } from './token-source.ts';

it.each([
  { file: '/old', label: 'keep' },
  { command: ['/bin/print'], label: 'keep' },
  { app: { client: 'Iv1', key: { file: '/key' }, label: 'keep' } },
  { app: { client: 'Iv1', key: { file: '/key', label: 'keep' } } },
])('a source with a key the fields do not show is not edited in them, as a save would drop it: %j', (source) => {
  expect(tokenDraftOf(source)).toBeNull();
});
