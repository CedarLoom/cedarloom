import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cedarloomSites } from './sites.mts';

const json = (body: unknown, status = 200) => Response.json(body, { status });

void test('fetches brand/sites.json at the pinned commit and orders entries by order', async () => {
  let seen = '';
  const sites = await cedarloomSites((url) => {
    seen = url;
    return Promise.resolve(
      json([
        { label: 'Orca plugins', url: 'https://cedarloom.github.io/orca/', order: 3 },
        { label: 'Workflow', url: 'https://cedarloom.github.io/cedarloom/', order: 1 },
        { label: 'Directory', url: 'https://cedarloom.github.io/directory/', order: 2 },
      ]),
    );
  });
  assert.equal(
    seen,
    'https://raw.githubusercontent.com/CedarLoom/cedarloom/9d4e9dae277a15b3f928767467def250eb75d489/brand/sites.json',
  );
  assert.deepEqual(sites, [
    { label: 'Workflow', url: 'https://cedarloom.github.io/cedarloom/', order: 1 },
    { label: 'Directory', url: 'https://cedarloom.github.io/directory/', order: 2 },
    { label: 'Orca plugins', url: 'https://cedarloom.github.io/orca/', order: 3 },
  ]);
});

void test('falls back to the pinned CedarLoom site list on HTTP error or offline failure', async () => {
  // The expectation repeats the fallback list on purpose: it is the reference, not a copy of production code.
  /* jscpd:ignore-start */
  const expected = [
    { label: 'Home', url: 'https://cedarloom.github.io/', order: 1 },
    { label: 'Workflow', url: 'https://cedarloom.github.io/cedarloom/', order: 2 },
    { label: 'CLI', url: 'https://cedarloom.github.io/cedarloom/cli', order: 3 },
    { label: 'Directory', url: 'https://cedarloom.github.io/directory/', order: 4 },
    { label: 'Orca plugins', url: 'https://cedarloom.github.io/orca/', order: 5 },
    { label: 'App', url: 'https://cedarloom.github.io/app/', order: 6 },
  ];
  /* jscpd:ignore-end */
  assert.deepEqual(await cedarloomSites(() => Promise.resolve(json({}, 503))), expected);
  assert.deepEqual(await cedarloomSites(() => Promise.reject(new Error('offline'))), expected);
});
