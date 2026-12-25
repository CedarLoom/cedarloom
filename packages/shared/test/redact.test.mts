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

test('redact: a value after Bearer, Basic or token goes, and a word or a path there stays', () => {
  const gone = [
    'token 0123456789abcdef0123456789abcdef01234567',
    'Basic dXNlcjpwYXNzd29yZA==',
    'basic abcdefghijkl/mnopqrst+uvwx',
    'Basic abcdefghijklmnopqrstuv==',
    'bearer abcdefghijklmnop/qrstuvwxyz0',
    'Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.c2lnbmF0dXJlLXZhbHVl',
    'token github_pat_abcdefghijklmnopqrstuvwxyz',
    'Authorization: Basic abcdefghijklmnopqrst',
    'authorization=token abcdefghijklmnopqrst',
    '{"Authorization": "Bearer abcdefghijklmnopqrst',
    '{\\"authorization\\":\\"Bearer abcdefghijklmnopqrst',
  ];
  assert.deepEqual(gone.map(redact), gone.map((text) => text.replace(/ [^ ]+$/, ' [redacted]')));
  const kept = [
    'the token packages/shared/src/redact.mts:10 reads',
    'a basic authentication-middleware check',
    'Basic accessibility/contrast and token budget-per-repository.',
    'the bearer authentication-header, and token docs/plugins/index.md#model-map',
    'authorization is basic authentication-middleware',
  ];
  assert.deepEqual(kept.map(redact), kept);
});
