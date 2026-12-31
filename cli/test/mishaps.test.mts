import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setup } from './fixtures.mts';

test('cli: mishaps report prints each cause of the mishap folder with its kind and Seen dates, never its text', () => {
  const { home, cli } = setup('{}');
  const folder = join(home, 'state', 'cedarloom', 'mishaps');
  mkdirSync(folder, { recursive: true });
  const cause = (slug: string, kind: string, status: string, seen: string[]) => writeFileSync(join(folder, `${slug}.md`), `# T\n\n- Kind: ${kind}\n- Cost: secret cost\n- Status: ${status}\n\nSecret text.\n\n## Seen\n${seen.map((d: string) => `- ${d} w: c\n`).join('')}`);
  cause('guard-refuses-shell-variable', 'rule blocked work', 'new', ['2026-11-01', '2026-11-03']);
  cause('review-round-over-nit', 'waste', 'declined', ['2026-11-02']);
  cause('flaky-test', 'failure', 'done 2026-11-01 0.99.0', ['2026-11-07 (0.99.0)']);
  cause('wrong-base-branch', 'failure', 'accepted 2026-11-10', ['2026-11-04', '2026-11-05', '2026-11-06']);
  const out = cli('mishaps', '--json');
  assert.equal(out.status, 0, out.stderr);
  assert.doesNotMatch(out.stdout, /secret/i);
  assert.deepEqual(JSON.parse(out.stdout).causes.map((c: { slug: unknown; kind: unknown; status: unknown; status_date: unknown; seen: unknown; seen_per_week_before: unknown; returned: unknown }) => [c.slug, c.kind, c.status, c.status_date, c.seen, c.seen_per_week_before, c.returned]), [
    ['flaky-test', 'failure', 'done', '2026-11-01', ['2026-11-07'], 0, true],
    ['wrong-base-branch', 'failure', 'accepted', '2026-11-10', ['2026-11-04', '2026-11-05', '2026-11-06'], 0.75, false],
    ['guard-refuses-shell-variable', 'rule blocked work', 'new', null, ['2026-11-01', '2026-11-03'], undefined, false],
    ['review-round-over-nit', 'waste', 'declined', null, ['2026-11-02'], undefined, false],
  ]);
  const text = cli('mishaps');
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^folder: .*\n1 flaky-test \(done 2026-11-01 0\.99\.0, returned\)$/m);
  assert.match(text.stdout, /^3 wrong-base-branch \(accepted 2026-11-10\)$/m);
});
