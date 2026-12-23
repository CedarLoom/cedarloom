import assert from 'node:assert/strict';
import { test } from 'node:test';
import { kilobytes, memoryWarning, parseSwapUsage, parseTop } from '../src/memory-use.mts';

const GiB = 2 ** 30;

test('memory: the swap in use and the largest process come from macOS\' sysctl and top, and Linux\' kB fields', () => {
  assert.equal(parseSwapUsage('total = 80896.00M  used = 79872.50M  free = 1023.50M  (encrypted)\n'), 79872.5 * 2 ** 20);
  assert.throws(() => parseSwapUsage('vm.swapusage: unknown oid'));
  const top = 'Processes: 700 total\nPhysMem: 35G used\n\nPID    MEM   COMMAND   \n0      99G   kernel_task\n412    96G+  Some Service Hel\n15309  3537M python3.13\n';
  assert.deepEqual(parseTop(top), { pid: 412, name: 'Some Service Hel', bytes: 96 * GiB });
  assert.throws(() => parseTop('Processes: 700 total\n'));
  const fields = kilobytes('Name:\tnode\nVmRSS:\t    2048 kB\nVmSwap:\t    1024 kB\nThreads:\t7\n');
  assert.deepEqual([fields.get('VmRSS'), fields.get('VmSwap'), fields.get('Threads')], [2 ** 21, 2 ** 20, undefined]);
});

test('memory: warns when swap is larger than the memory or one process holds more than half of it, naming the process', () => {
  const use = (swap: number | null, bytes: number) => memoryWarning({ totalBytes: 36 * GiB, swapBytes: swap === null ? null : swap * GiB, largest: { pid: 412, name: 'hogd', bytes: bytes * GiB } });
  assert.equal(use(36, 18), null);
  assert.equal(use(null, 2), null);
  for (const part of ['79.0 GiB', '36.0 GiB', 'hogd', '412', '4.0 GiB']) assert.ok(use(79, 4)?.includes(part), part);
  for (const part of ['hogd', '412', '96.0 GiB']) assert.ok(use(1, 96)?.includes(part), part);
  // The swap warns too when the largest process could not be read.
  assert.ok(memoryWarning({ totalBytes: 36 * GiB, swapBytes: 40 * GiB, largest: null })?.includes('40.0 GiB'));
});
