import { expect, test } from 'vitest';
import { cedarloomSites } from './sites.mts';

const json = (body: unknown, status = 200) => Response.json(body, { status });

test('fetches brand/sites.json at the pinned commit and orders entries by order', async () => {
  let seen = '';
  const sites = await cedarloomSites((url) => {
    seen = url;
    return Promise.resolve(
      json([
        { label: 'Plugins', url: 'https://cedarloom.github.io/plugins/', order: 3 },
        { label: 'Workflow', url: 'https://cedarloom.github.io/cedarloom/', order: 1 },
        { label: 'Directory', url: 'https://cedarloom.github.io/directory/', order: 2 },
      ]),
    );
  });
  expect(seen).toBe(
    'https://raw.githubusercontent.com/CedarLoom/cedarloom/f04a3ee4c5818ce5614df6fd56fab79f9d2d0d4d/brand/sites.json',
  );
  expect(sites).toStrictEqual([
    { label: 'Workflow', url: 'https://cedarloom.github.io/cedarloom/', order: 1 },
    { label: 'Directory', url: 'https://cedarloom.github.io/directory/', order: 2 },
    { label: 'Plugins', url: 'https://cedarloom.github.io/plugins/', order: 3 },
  ]);
});

test('falls back to the pinned CedarLoom site list on HTTP error or offline failure', async () => {
  // The expectation repeats the fallback list on purpose: it is the reference, not a copy of production code.
  /* jscpd:ignore-start */
  const expected = [
    { label: 'Home', url: 'https://cedarloom.github.io/', order: 1 },
    { label: 'App', url: 'https://cedarloom.github.io/app/', order: 2 },
    { label: 'Workflow', url: 'https://cedarloom.github.io/cedarloom/', order: 3 },
    { label: 'CLI', url: 'https://cedarloom.github.io/cedarloom/cli', order: 4 },
    { label: 'Directory', url: 'https://cedarloom.github.io/directory/', order: 5 },
    { label: 'Plugins', url: 'https://cedarloom.github.io/plugins/', order: 6 },
  ];
  /* jscpd:ignore-end */
  expect(await cedarloomSites(() => Promise.resolve(json({}, 503)))).toStrictEqual(expected);
  expect(await cedarloomSites(() => Promise.reject(new Error('offline')))).toStrictEqual(expected);
});
