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
    'https://raw.githubusercontent.com/CedarLoom/cedarloom/e06ee70147ec42fbe8b8436a9072a2296cda141c/brand/sites.json',
  );
  assert.deepEqual(sites, [
    { label: 'Workflow', url: 'https://cedarloom.github.io/cedarloom/', order: 1 },
    { label: 'Directory', url: 'https://cedarloom.github.io/directory/', order: 2 },
    { label: 'Orca plugins', url: 'https://cedarloom.github.io/orca/', order: 3 },
  ]);
});

void test('falls back to the pinned CedarLoom site list on HTTP error or offline failure', async () => {
  const expected = [
    { label: 'Workflow', url: 'https://cedarloom.github.io/cedarloom/', order: 1 },
    { label: 'Directory', url: 'https://cedarloom.github.io/directory/', order: 2 },
    { label: 'Orca plugins', url: 'https://cedarloom.github.io/orca/', order: 3 },
  ];
  assert.deepEqual(await cedarloomSites(() => Promise.resolve(json({}, 503))), expected);
  assert.deepEqual(await cedarloomSites(() => Promise.reject(new Error('offline'))), expected);
});
