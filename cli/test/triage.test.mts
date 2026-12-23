import { test } from 'node:test';
import { parses } from './fixtures.mts';

void test('triage: parses its arguments and refuses wrong ones', () => parses([
  [['triage'], { name: 'triage', args: [] }],
  [['triage', 'o/r', '--dry-run', '--json'], { name: 'triage', args: ['o/r', '--dry-run', '--json'] }],
], [['triage', 'o/r', '--dry-run', '--last'], ['triage', 'r']]));
