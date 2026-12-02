import { describe, expect, it } from 'vitest';
import { nodeSupported } from './node-range.js';

describe('nodeSupported', () => {
  it.each([
    ['20.19.0', false],
    ['22.17.1', false],
    ['22.18.0', true],
    ['22.22.2', true],
    ['23.0.0', false],
    ['24.2.9', false],
    ['24.3.0', true],
    ['26.13.0', true],
  ])('reads %s against >=22.18 <23 || >=24.3 as %s', (version, supported) => {
    expect(nodeSupported(version, '>=22.18 <23 || >=24.3')).toBe(supported);
  });
});
