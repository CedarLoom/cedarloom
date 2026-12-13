import { expect, test } from 'vitest';
import { cedarloomSites } from './sites.mts';

const json = (body: unknown, status = 200) => Response.json(body, { status });

test('fetches brand/sites.json at the pinned commit and orders entries by order', async () => {
  let seen = '';
  const sites = await cedarloomSites((url) => {
    seen = url;
    return Promise.resolve(
      json([
        { label: 'Integrations', url: 'https://cedarloom.github.io/integrations/', order: 3 },
        { label: 'Workflow', url: 'https://cedarloom.github.io/cedarloom/', order: 1 },
        { label: 'Directory', url: 'https://cedarloom.github.io/directory/', order: 2 },
      ]),
    );
  });
  expect(seen).toBe(
    'https://raw.githubusercontent.com/CedarLoom/cedarloom/28809c1acf88f57d3412acff97584afb1d00fcbc/brand/sites.json',
  );
  expect(sites).toStrictEqual([
    { label: 'Workflow', url: 'https://cedarloom.github.io/cedarloom/', order: 1 },
    { label: 'Directory', url: 'https://cedarloom.github.io/directory/', order: 2 },
    { label: 'Integrations', url: 'https://cedarloom.github.io/integrations/', order: 3 },
  ]);
});

test('falls back to the pinned CedarLoom site list on HTTP error or offline failure', async () => {
  // The expectation repeats the fallback list on purpose: it is the reference, not a copy of production code.
  /* jscpd:ignore-start */
  const expected = [
    { label: 'Home', url: 'https://cedarloom.github.io/', order: 1 },
    { label: 'Workflow', url: 'https://cedarloom.github.io/cedarloom/', order: 2 },
    { label: 'CLI', url: 'https://cedarloom.github.io/cedarloom/cli', order: 3 },
    { label: 'App', url: 'https://cedarloom.github.io/app/', order: 4 },
    { label: 'Directory', url: 'https://cedarloom.github.io/directory/', order: 5 },
    { label: 'Integrations', url: 'https://cedarloom.github.io/integrations/', order: 6 },
  ];
  /* jscpd:ignore-end */
  expect(await cedarloomSites(() => Promise.resolve(json({}, 503)))).toStrictEqual(expected);
  expect(await cedarloomSites(() => Promise.reject(new Error('offline')))).toStrictEqual(expected);
});
