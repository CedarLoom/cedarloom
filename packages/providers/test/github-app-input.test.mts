import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appInput } from '../providers/tracker/github/app.mts';

const good = { client: 'Iv23liTEST0001', privateKeyPem: 'pem', api: 'https://api.github.com', ownerRepo: 'acme/widgets', permissions: { contents: 'write', pull_requests: 'write' } };

test('github app input: a mint input keeps exactly the fields the call needs', () => {
  assert.deepEqual(appInput({ ...good, extra: 'dropped' }, 'mint'), good);
  assert.deepEqual(appInput({ ...good, api: 'http://127.0.0.1:8443' }, 'login').api, 'http://127.0.0.1:8443');
});

test('github app input: an invalid field is refused before any request', () => {
  for (const bad of [
    { api: 'http://api.github.com' },
    { api: 'https://user:pw@api.github.com' },
    { api: 'https://api.github.com/?x=1' },
    { api: 'https://api.github.com#' },
    { client: 'a b' },
    { privateKeyPem: '' },
    { ownerRepo: '../etc' },
    { permissions: { contents: 'write', administration: 'write' } },
    { permissions: { contents: 'admin' } },
  ]) assert.throws(() => appInput({ ...good, ...bad }, 'mint'), /GitHub App input|Refusing to send/);
  assert.throws(() => appInput(null, 'mint'), /GitHub App input/);
});
