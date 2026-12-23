import assert from 'node:assert/strict';
import { test } from 'node:test';
import { redact } from '../src/redact.mts';

test('redact: a secret of a known shape goes, including in JSON-escaped text,', () => {
  const cases: [string, string][] = [
    ['token ghp_abcdefghijklmnopqrstuvwxyz0123456789 here', 'token [redacted] here'],
    ['key sk-ant-api03-abcdefghijklmnopqrstu end', 'key [redacted] end'],
    ['Authorization: Bearer abcdefghijklmnopqrstuvwxyz012345', 'Authorization: Bearer [redacted]'],
    ['Authorization: token 0123456789abcdef0123456789abcdef01234567', 'Authorization: token [redacted]'],
    ['GH_TOKEN=abc123456 run', 'GH_TOKEN=[redacted] run'],
    ['{"password": "hunter2hunter2"}', '{"password": "[redacted]"}'],
    ['{\\"password\\":\\"hunter2secret\\"}', '{\\"password\\":\\"[redacted]\\"}'],
    ['DATABASE_URL=postgres://user:s3cretpass@host/db', 'DATABASE_URL=postgres://user:[redacted]@host/db'],
    ['-----BEGIN RSA PRIVATE KEY-----\nMIIabc\n-----END RSA PRIVATE KEY-----!', '[redacted]!'],
    ['plain text at 5pm, see https://example.com/a:b/c', 'plain text at 5pm, see https://example.com/a:b/c'],
  ];
  assert.deepEqual(cases.map(([text]) => redact(text)), cases.map(([, redacted]) => redacted));
});
