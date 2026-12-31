import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nodeSupported } from '@cedarloom/shared/node-range';

test('nodeSupported reads a version against ">=" and "<" sets', () => {
  const versions = ['20.19.0', '22.17.1', '22.18.0', '22.22.2', '23.0.0', '24.2.9', '24.3.0', '26.13.0'];
  assert.deepEqual(versions.filter((version) => nodeSupported(version, '>=22.18 <23 || >=24.3')), ['22.18.0', '22.22.2', '24.3.0', '26.13.0']);
});
