// Bounds the time of a read of a long hostile text.
import assert from 'node:assert/strict';

// What read returns, within 2 seconds: a pattern whose time grows with the square of the text's length takes far longer on these texts.
export function quick<T>(read: () => T): T {
  const start = performance.now();
  const result = read();
  const ms = performance.now() - start;
  assert.ok(ms < 2000, `took ${Math.round(ms)} ms`);
  return result;
}
