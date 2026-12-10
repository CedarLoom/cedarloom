import { expect, test } from 'vitest';
import { repoFacts } from './repo-facts.mts';

const json = (body: unknown, status = 200) => Response.json(body, { status });

test('stars, forks and the latest release tag, with the token when given', async () => {
  const seen: Record<string, string | null> = {};
  const facts = await repoFacts('o/r', 't0k', (url, init) => {
    seen[url] = new Headers(init.headers).get('Authorization');
    return Promise.resolve(
      url.endsWith('/releases/latest') ? json({ tag_name: 'v1.2.0' }) : json({ stargazers_count: 12, forks_count: 3 }),
    );
  });
  expect(facts).toStrictEqual({ tag: 'v1.2.0', stars: 12, forks: 3 });
  expect(seen['https://api.github.com/repos/o/r']).toBe('Bearer t0k');
});

test('without a release the newest tag is used', async () => {
  const facts = await repoFacts('o/r', undefined, (url) => {
    if (url.endsWith('/releases/latest')) return Promise.resolve(json({}, 404));
    if (url.endsWith('/tags')) return Promise.resolve(json([{ name: 'v0.3.0' }, { name: 'v0.2.0' }]));
    return Promise.resolve(json({ stargazers_count: 1, forks_count: 0 }));
  });
  expect(facts).toStrictEqual({ tag: 'v0.3.0', stars: 1, forks: 0 });
});

test('a failing or rate-limited API leaves the facts out and does not throw', async () => {
  expect(await repoFacts('o/r', undefined, () => Promise.resolve(json({}, 403)))).toStrictEqual({});
  expect(await repoFacts('o/r', undefined, () => Promise.reject(new Error('offline')))).toStrictEqual({});
});
