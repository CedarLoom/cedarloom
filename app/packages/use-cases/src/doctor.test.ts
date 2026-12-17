import { expect, it } from 'vitest';
import { doctor } from './doctor.ts';

it('passes a supported Node.js', () => {
  expect(doctor({ node: '26.13.0', required: '>=26' })).toEqual({
    report: { checks: [{ id: 'node', status: 'pass' }] },
    findings: [],
  });
});

it('fails an unsupported Node.js', () => {
  expect(doctor({ node: '24.1.0', required: '>=26' })).toEqual({
    report: { checks: [{ id: 'node', status: 'fail' }] },
    findings: [{ code: 'node.version-unsupported', severity: 'error', params: { found: '24.1.0', required: '>=26' } }],
  });
});
