import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (name) => readFileSync(new URL(`../skills/workflow/${name}`, import.meta.url), 'utf8');
const skill = read('SKILL.md');

test('workflow: the review agent names every risky term of the workflow skill', () => {
  // A subagent sees only its own text, so the reviewer judges riskiness from its own copy of the list.
  const review = readFileSync(new URL('../agents/review.md', import.meta.url), 'utf8');
  const risky = skill.match(/^ *- Risky: ([^\n]*)\.$/m)?.[1];
  assert.ok(risky);
  for (const term of risky.split(', ')) assert.ok(review.includes(term), term);
});
