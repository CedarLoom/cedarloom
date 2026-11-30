import assert from 'node:assert/strict';
import { test } from 'node:test';
import { triage } from '../skills/coordinate/security.mjs';

const dependency = { package: { ecosystem: 'npm', name: 'lodash' }, manifest_path: 'site/package-lock.json' };
const read = {
  dependabot: [
    { number: 4, html_url: 'https://github.com/O/R/security/dependabot/4', dependency, security_vulnerability: { first_patched_version: { identifier: '4.17.21' } } },
    { number: 5, html_url: 'https://github.com/O/R/security/dependabot/5', dependency, security_vulnerability: { first_patched_version: null } },
  ],
  'secret-scanning': [{ number: 2, html_url: 'https://github.com/O/R/security/secret-scanning/2' }],
};

test('security: in a private repository a Dependabot alert with a patched version gets a fix, every other alert a report, each keyed by the lower-case repository', () => {
  assert.deepEqual(triage('O/R', read, 'PRIVATE'), [
    { key: 'o/r dependabot-4-fix', kind: 'dependabot', number: 4, url: 'https://github.com/O/R/security/dependabot/4', action: 'fix', fix: { ecosystem: 'npm', package: 'lodash', manifest: 'site/package-lock.json', version: '4.17.21' } },
    { key: 'o/r dependabot-5-report', kind: 'dependabot', number: 5, url: 'https://github.com/O/R/security/dependabot/5', action: 'report' },
    { key: 'o/r secret-scanning-2-report', kind: 'secret-scanning', number: 2, url: 'https://github.com/O/R/security/secret-scanning/2', action: 'report' },
  ]);
});

test('security: in a public or internal repository every alert gets a report, a patched Dependabot alert too', () => {
  for (const visibility of ['PUBLIC', 'INTERNAL']) {
    assert.deepEqual(triage('O/R', read, visibility), [
      { key: 'o/r dependabot-4-report', kind: 'dependabot', number: 4, url: 'https://github.com/O/R/security/dependabot/4', action: 'report' },
      { key: 'o/r dependabot-5-report', kind: 'dependabot', number: 5, url: 'https://github.com/O/R/security/dependabot/5', action: 'report' },
      { key: 'o/r secret-scanning-2-report', kind: 'secret-scanning', number: 2, url: 'https://github.com/O/R/security/secret-scanning/2', action: 'report' },
    ], visibility);
  }
});
