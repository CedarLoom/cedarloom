import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lacksPicture, withPart } from './pr-pictures.mjs';

test('pr-pictures: its part goes to the end of the Summary, is replaced there and leaves the rest as it is', () => {
  const text = '## Summary\r\n\r\nMine, $& kept.\r\n\r\n## Risk\r\n\r\nLow.';
  const first = withPart(text, 'one $&');
  assert.equal(first, '## Summary\r\n\r\nMine, $& kept.\n\n<!-- pictures:start -->\none $&\n<!-- pictures:end -->\n\n## Risk\r\n\r\nLow.');
  assert.equal(withPart(first, 'two $&'), first.replace('one', 'two'));
  assert.equal(withPart(first, 'one $&'), first);
  assert.equal(withPart(text, ''), text);
  // A marker whose partner a person deleted never takes the text up to the next part with it.
  assert.equal(withPart(`<!-- pictures:start -->\nMine.\n${first}`, 'two $&'), `<!-- pictures:start -->\nMine.\n${first.replace('one', 'two')}`);
});

test('pr-pictures: a changed view needs a picture or a reason, and what the template says in a comment is neither', () => {
  const view = [{ filename: 'app/packages/ui/src/home.tsx' }];
  assert.equal(lacksPicture(view, '## Summary\n\nText.\n\nNo user-visible change\n\n<!-- ![a](b)\nNo user-visible change: why -->'), true);
  assert.equal(lacksPicture(view, 'No user-visible change: <why>'), true);
  assert.equal(lacksPicture(view, 'Text.\n\nNo user-visible change: a rename.'), false);
  assert.equal(lacksPicture(view, '| New | ![home](u) |'), false);
  assert.equal(lacksPicture(view, '<img width="9" src="u">'), false);
  assert.equal(lacksPicture([{ filename: 'app/packages/ui/src/home.ts' }, { filename: 'app/docs/screenshots/home-light.png' }], ''), false);
});
