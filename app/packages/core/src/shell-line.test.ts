import { describe, expect, it } from 'vitest';
import { shellLine } from './shell-line.ts';

describe('shellLine', () => {
  it('keeps safe words and quotes the others', () => {
    expect(shellLine(['gh', 'pr', 'merge', '7', '-R', 'acme/site', '--body', "it's done", ''])).toBe(
      "gh pr merge 7 -R acme/site --body 'it'\\''s done' ''",
    );
  });
});
