import assert from 'node:assert/strict';
import test from 'node:test';
import { heldRows, missingItems, proofs, statesStatus } from '../src/issue-text.mts';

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

// An item this takes for matched merges a pull request that says nothing of it, and nothing else would tell.
test('missingItems: each item of a ticket needs a row of its own with a status, in other words too, and of two alike items the one without its row is named', () => {
  const ticket = '**Goal:** x\n\n## Done when\n\n- [ ] The export keeps the order of the rows. Check: `pnpm test rows`\n- [ ] The export keeps the order of the columns. Check: `pnpm test columns`\n- [ ] A failed upload says why, in English and German,\n  and keeps the file. Check: `pnpm test upload`\n\n## Links\n\n- none\n';
  const ROWS = 'The export keeps the order of the rows.', COLUMNS = 'The export keeps the order of the columns.', UPLOAD = 'A failed upload says why, in English and German, and keeps the file.';
  const cases: [string, string[]][] = [
    ['- Failed uploads keep the file and say why: met, a\n- Rows keep their order in the export: met, b\n- Order of the columns kept in\n  the export: not met, c', []],
    ['- **Met:** The export keeps the order of the columns.\n- **Not checked:** A failed upload says why.', [ROWS]],
    ['| Item | Status |\n|---|---|\n| The export keeps the order of the rows | met |\n| A failed upload says why | met |', [COLUMNS]],
    ['- [x] The export keeps the order of the rows.\n- The export keeps the order of the columns: met\n- The docs name the new flag: met, d', [ROWS, UPLOAD]],
    ['- All done: met', [ROWS, COLUMNS, UPLOAD]],
  ];
  for (const [section, missing] of cases) assert.deepEqual(missingItems(ticket, `## Done when\n\n${section}\n\n## Risk\n\n- A failed upload says why: met\n`), missing, section);
  assert.deepEqual(missingItems('No list here.', ''), []);
});

// A proof this does not see is never looked for, so a row merges on a skipped check or a file that is not there.
test('proofs: the CI checks, tests and files a met row names after its status, and none of its item, a glob, a link or a row that is not met', () => {
  const read = (row: string) => proofs(`**Done when:**\n${row}\n`).map(({ checks, tests, files }) => ({ checks: checks.filter((c) => c.sure).map((c) => c.name), tests, files }));
  const cases: [string, { checks: string[]; tests: string[]; files: string[] }[]][] = [
    ['- It opens: met, CI runs "Escape closes "Not sent yet"" in app/e2e/inbox.spec.ts.', [{ checks: [], tests: ['Escape closes "Not sent yet"'], files: ['app/e2e/inbox.spec.ts'] }]],
    ['- It builds: met, the CI jobs `site` and `app-e2e (1)` pass', [{ checks: ['site', 'app-e2e (1)'], tests: [], files: [] }]],
    ['- **Met:** It builds. CI\'s `site` job passes', [{ checks: ['site'], tests: [], files: [] }]],
    ['- `lib/old.mts` is gone. Check: `node --test ./test/a.test.mts`: met, its tests "a" and "b" pass, see [the docs](docs/__x__/a.md#part) and https://example.com/x/y.html', [{ checks: [], tests: ['a', 'b'], files: ['test/a.test.mts', 'docs/__x__/a.md'] }]],
    ['- It runs: met, `node --test "test/*.test.mts"` and `b.spec.ts:12` pass', [{ checks: [], tests: [], files: ['b.spec.ts'] }]],
    ['- It runs: not checked, `test/a.test.mts` waits', []],
  ];
  for (const [row, named] of cases) assert.deepEqual(read(row), named, row);
});
