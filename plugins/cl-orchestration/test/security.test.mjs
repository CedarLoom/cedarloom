import assert from 'node:assert/strict';
import { test } from 'node:test';
import { triage } from '../skills/coordinate/security.mjs';

test('security: a Dependabot alert with a patched version gets a fix, every other alert a report', () => {
  const dependency = { package: { ecosystem: 'npm', name: 'lodash' }, manifest_path: 'site/package-lock.json' };
  const read = {
    dependabot: [
      { number: 4, html_url: 'https://github.com/o/r/security/dependabot/4', dependency, security_vulnerability: { first_patched_version: { identifier: '4.17.21' } } },
      { number: 5, html_url: 'https://github.com/o/r/security/dependabot/5', dependency, security_vulnerability: { first_patched_version: null } },
    ],
    'secret-scanning': [{ number: 2, html_url: 'https://github.com/o/r/security/secret-scanning/2' }],
  };
  assert.deepEqual(triage(read), [
    { key: 'dependabot-4-fix', kind: 'dependabot', number: 4, url: 'https://github.com/o/r/security/dependabot/4', action: 'fix', fix: { ecosystem: 'npm', package: 'lodash', manifest: 'site/package-lock.json', version: '4.17.21' } },
    { key: 'dependabot-5-report', kind: 'dependabot', number: 5, url: 'https://github.com/o/r/security/dependabot/5', action: 'report' },
    { key: 'secret-scanning-2-report', kind: 'secret-scanning', number: 2, url: 'https://github.com/o/r/security/secret-scanning/2', action: 'report' },
  ]);
});
