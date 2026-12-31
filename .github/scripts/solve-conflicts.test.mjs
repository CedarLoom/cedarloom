import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mergePo } from './solve-conflicts.mjs';

const po = (messages) => `msgid ""\nmsgstr ""\n"Language: en\\n"\n${Object.entries(messages).map(([id, text]) => `\n#. js-lingui-explicit-id\nmsgid "${id}"\nmsgstr "${text}"\n`).join('')}`;
const before = { 'ui.a': 'A', 'ui.b': 'B', 'ui.c': 'C', 'ui.d': 'D' };

test('the messages both sides add, change and remove survive the merge', () => {
  const branch = po({ 'ui.a': 'A', 'ui.branch': 'Branch', 'ui.b': 'New B', 'ui.d': 'D' });
  const main = po({ 'ui.a': 'New A', 'ui.main': 'Main', 'ui.b': 'B', 'ui.c': 'C', 'ui.last': 'Last' });
  assert.equal(mergePo({ base: po(before), branch, main }, 'en.po'), po({ 'ui.a': 'New A', 'ui.branch': 'Branch', 'ui.main': 'Main', 'ui.b': 'New B', 'ui.last': 'Last' }));
});

test('two texts for one id, or a new text for a message the other side removed, stop the merge and name the id', () => {
  const removed = { 'ui.a': 'A', 'ui.b': 'B', 'ui.c': 'C' };
  const cases = [
    [{ ...before, 'ui.x': 'One' }, { ...before, 'ui.x': 'Two' }, /ui\.x$/],
    [{ ...before, 'ui.d': 'One' }, { ...before, 'ui.d': 'Two' }, /ui\.d$/],
    [removed, { ...before, 'ui.d': 'New D' }, /ui\.d$/],
    [{ ...before, 'ui.d': 'New D' }, removed, /ui\.d$/],
  ];
  for (const [branch, main, id] of cases) assert.throws(() => mergePo({ base: po(before), branch: po(branch), main: po(main) }, 'en.po'), id);
});
