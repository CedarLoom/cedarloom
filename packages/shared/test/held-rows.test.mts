import assert from 'node:assert/strict';
import test from 'node:test';
import { heldRows, statesStatus } from '../src/issue-text.mts';
import { holds } from '../src/log.mts';

// A row this misses merges a pull request that says it is not done, and nothing else would tell.
test('heldRows: the rows a Done when section says are not met or not checked, in each form a person or a tool writes them, and none of a met row, a code block or a comment', () => {
  const held: [string, string[]][] = [
    ['- **Met:** a\ncontinued\n- **Not met:** b', ['Not met: b']],
    ['- [ ] Not checked: c\n1. not met d', ['Not checked: c', 'not met d']],
    ['- Exports keep order: not met, x\n- Zoom - not checked, w', ['Exports keep order: not met, x', 'Zoom - not checked, w']],
    ['- It is dark. Not met, waits\n- It is dark (not checked)', ['It is dark. Not met, waits', 'It is dark (not checked)']],
    ['- \u274c Not met: e', ['\u274c Not met: e']],
    ['| Item | Status |\n|---|---|\n| x | **Not met** |\n| y | met |', ['| x | Not met |']],
    ['### Logo\n- Not met: f', ['Not met: f']],
    ['**o/r#2**\n- g: not met', ['g: not met']],
    ['**The logo is dark:** not met, waits', ['The logo is dark: not met, waits']],
    ['A fence is ``` and a comment `<!--`.\n- Not met: h', ['Not met: h']],
    ['- **Met:** the opening <!-- marker is stripped\n- **Not met:** q', ['Not met: q']],
    ['1. met: r\n   ```\n   code\n    ```\n2. not met: s', ['not met: s']],
    ['- met: t\n  <!-- note\n- Not met: u', ['Not met: u']],
    ['- The page loads: not\n  met, it needs 3 s\n- **Not\n  checked:** v', ['The page loads: not met, it needs 3 s', 'Not checked: v']],
    ['- Rows marked (met) stay listed: not checked, w\n- `status.met` is written: not met', ['Rows marked (met) stay listed: not checked, w', '`status.met` is written: not met']],
    ['  ```\nlog\n```\n\n- Not met: x', ['Not met: x']],
    ['- ```\n  cmd\n  ```\n  - Not met: y', ['Not met: y']],
    ['- the toast shows\n  done when the upload ends: met\n### Logo\n- Not met: z', ['Not met: z']],
    ['- **Met:** i, not met before\n- j: met, `t` passes (not checked on Windows)\n- [x] k: met.', []],
    ['```\n- Not met: l\n```\n<!--\n- Not met: m\n-->\n<!-- - Not met: n -->', []],
  ];
  for (const [section, rows] of held) assert.deepEqual(heldRows(`Uses \`\`\` once.\r\n\n## Done when\n\n${section}\n\n## Risk\n\n--> - Not checked: Windows. \`\`\``), rows, section);
  assert.deepEqual(heldRows('**Done when:**\n**Not met:** o\n\n**Risk:** low\n- Not met: p'), ['Not met: o']);
  assert.deepEqual([statesStatus('- It builds'), statesStatus('- It builds,\n  in a wrapped line: met, `t` passes')], [false, true]);
});

test('holds: a line about the work mode of a project holds no start', () => {
  const lines = [
    'o/r: held: not picked in work mode watch',
    'o/r trigger nightly: fix held: not picked in work mode fix',
    'o/r#1: not picked: it waits, the project is in work mode watch',
    'o/r#2: held: blocked by #3',
  ].map((line) => `2026-12-01T00:00:00.000Z info ${line}`);
  assert.deepEqual(holds(lines.join('\n')).map((h) => h.key), ['o/r#2']);
});
