import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lacksPicture, table, withPart } from './pr-pictures.mjs';

const link = (side, path) => `${side}:${path}`;
const shot = 'app/docs/screenshots/home-light.png';

test('pr-pictures: a changed, a new, a renamed and a removed screenshot get their row, another file none', () => {
  assert.equal(table([
    { filename: shot, status: 'modified' },
    { filename: 'app/packages/ui/e2e/guards.spec.ts-snapshots/guards-off-dark-chromium-linux.png', status: 'added' },
    { filename: 'app/docs/screenshots/b.png', status: 'renamed', previous_filename: 'app/docs/screenshots/a.png' },
    { filename: 'app/docs/screenshots/c.png', status: 'removed' },
    { filename: 'site/static/logo.png', status: 'modified' },
    { filename: 'app/docs/screenshots/x](y).png', status: 'added' },
  ], link), `| Before | After |
| --- | --- |
| home, light<br>![home, light, before](before:app/docs/screenshots/home-light.png) | home, light<br>![home, light, after](after:app/docs/screenshots/home-light.png) |
| New | guards-off, dark<br>![guards-off, dark, after](after:app/packages/ui/e2e/guards.spec.ts-snapshots/guards-off-dark-chromium-linux.png) |
| b<br>![b, before](before:app/docs/screenshots/a.png) | b<br>![b, after](after:app/docs/screenshots/b.png) |
| c<br>![c, before](before:app/docs/screenshots/c.png) | Removed |`);
  assert.equal(table([{ filename: 'app/packages/ui/src/home.tsx', status: 'modified' }], link), '');
});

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
  assert.equal(lacksPicture([{ filename: 'app/packages/ui/src/home.ts' }, { filename: shot }], ''), false);
});
