// The shape of brand/sites.json, which every CedarLoom site reads for its navbar.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';

const sites = JSON.parse(readFileSync(new URL('sites.json', import.meta.url), 'utf8'));

test('each site has exactly a label, an https url and an integer order, with no url or order twice', () => {
  assert.ok(Array.isArray(sites) && sites.length > 0);
  for (const site of sites) {
    assert.deepEqual(Object.keys(site).sort(), ['label', 'order', 'url']);
    assert.ok(typeof site.label === 'string' && site.label.trim() !== '', `label of ${JSON.stringify(site)}`);
    assert.equal(new URL(site.url).protocol, 'https:');
    assert.ok(Number.isInteger(site.order), `order of ${site.label}`);
  }
  assert.equal(new Set(sites.map((site) => site.url)).size, sites.length);
  assert.equal(new Set(sites.map((site) => site.order)).size, sites.length);
});
