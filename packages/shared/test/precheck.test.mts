import assert from 'node:assert/strict';
import { test } from 'node:test';
import { trusts, validLogin, writers } from '../src/precheck.mts';

test('precheck: writers and trusts accept email-shaped, dotted, and single-character logins and propagate lookup errors without caching', () => {
  const roles: Record<string, string> = {
    'alice@example.com': 'write',
    'alice.smith+dev@sub.example.com': 'admin',
    'alice@corp': 'write',
    'marcel.amirault': 'write',
    'a.b.c': 'read',
    w: 'write',
    'reader@example.com': 'none',
  };
  const writes = writers((login) => {
    if (!Object.hasOwn(roles, login)) throw new Error(`unexpected lookup: ${login}`);
    return roles[login]!;
  });
  for (const [login, expected] of [
    ['alice@example.com', true],
    ['alice.smith+dev@sub.example.com', true],
    ['alice@corp', true],
    ['marcel.amirault', true],
    ['a.b.c', false],
    ['w', true],
    ['reader@example.com', false],
  ] as const) {
    assert.equal(validLogin(login), true, login);
    assert.equal(writes(login), expected, login);
  }
  const trusted = trusts({ trustedAuthors: [] }, writes);
  assert.equal(trusted({ author: 'alice@example.com', association: 'MEMBER' }), true);
  assert.equal(trusted({ author: 'marcel.amirault', association: 'COLLABORATOR' }), true);
  assert.equal(trusted({ author: 'a.b.c', association: 'MEMBER' }), false);
  assert.equal(trusted({ author: 'alice@example.com', association: 'NONE' }), false);

  let failed = false;
  const retrying = writers((login) => {
    if (!failed) {
      failed = true;
      throw new Error(`temporary error for ${login}`);
    }
    return 'write';
  });
  assert.throws(() => retrying('alice@example.com'), /temporary error for alice@example\.com/);
  assert.equal(retrying('alice@example.com'), true);
});

test('precheck: writers and validLogin reject empty, traversal, injection, whitespace, control, malformed, bot, and overlong logins without calling permission', () => {
  const writes = writers((login) => { throw new Error(`unexpected permission lookup: ${login}`); });
  for (const bad of [
    '',
    undefined,
    null,
    42,
    '.',
    '..',
    '.alice',
    'alice.',
    'a..b',
    '../admin',
    'a/b',
    'a\\b',
    'alice bob',
    ' alice',
    'alice ',
    'alice\t',
    'alice\n',
    'alice\r',
    'alice\x00',
    'alice\x1f',
    'alice\x7f',
    'alice\u200b',
    'alice\u202e',
    'alice?admin=1',
    'alice#frag',
    'alice%2f',
    'alice%40example.com',
    '-alice',
    '@example.com',
    'alice@',
    'alice@@example.com',
    'alice@a@b.com',
    'alice.@example.com',
    'alice@.example.com',
    'alice@example.com.',
    'alice@example..com',
    'alice@-example.com',
    'alice@example-.com',
    'coderabbitai[bot]',
    'app/dependabot',
    'a'.repeat(257),
  ]) {
    assert.equal(validLogin(bad), false, JSON.stringify(bad));
    assert.equal(writes(bad as string | undefined), false, JSON.stringify(bad));
  }
});
