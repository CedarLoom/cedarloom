// What a session's tokens cost by ccusage's output (packages/monitor/src/cost.mts).
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { prices, sessionCosts } from '../src/cost.mts';

test('cost: a session\'s rows of two project folders count together, and OpenCode\'s reasoning tokens lower the rate', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'cost-')), 'ccusage.mjs');
  const row = (modelName: string, cost: number, inputTokens: number, outputTokens = 0) => ({ modelName, cost, inputTokens, outputTokens });
  const sessions = {
    claude: [{ sessionId: 's', modelBreakdowns: [row('opus', 2, 100)] }, { sessionId: 's', modelBreakdowns: [row('opus', 4, 100), row('haiku', 1, 100)] }],
    opencode: [{ sessionId: 'o', totalTokens: 2000, modelBreakdowns: [row('m', 4, 1000, 100)] }],
  };
  writeFileSync(file, `console.log(JSON.stringify({ sessions: (${JSON.stringify(sessions)})[process.argv[2]] }));\n`);
  const price = prices(sessionCosts(file, ['claude', 'opencode']));
  assert.deepEqual(price('claude', ['s'], 'opus'), { rate: 0.03, own: true });
  assert.deepEqual(price('claude', ['s'], 'haiku'), { rate: 0.01, own: true });
  assert.deepEqual(price('opencode', ['o'], 'm'), { rate: 0.002, own: true });
});
