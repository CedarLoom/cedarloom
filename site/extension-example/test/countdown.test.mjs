import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const program = fileURLToPath(new URL('../bin/countdown.mjs', import.meta.url));

// Runs the program as CedarLoom does: the settings go in as JSON, the answer comes back as JSON.
const run = (settings) => JSON.parse(execFileSync(program, { input: JSON.stringify(settings), encoding: 'utf8' }));

test('counts the days until the date', () => {
  const inAWeek = new Date();
  inAWeek.setDate(inAWeek.getDate() + 7);
  assert.equal(run({ date: inAWeek.toLocaleDateString('sv-SE') }).stats[0].value, 7);
});

test('asks for a date while none is set', () => {
  assert.equal(run({}).stats[0].value, 'No date');
});
