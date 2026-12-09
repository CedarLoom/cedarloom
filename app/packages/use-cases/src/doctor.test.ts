import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { doctor } from './doctor.ts';

const folder = (): string => {
  const path = realpathSync(mkdtempSync(join(tmpdir(), 'cedarloom-doctor-')));
  onTestFinished(() => rmSync(path, { recursive: true, force: true }));
  return path;
};

it('passes a supported Node.js in a Git project', () => {
  const project = folder();
  mkdirSync(join(project, '.git'));
  expect(doctor({ node: '26.13.0', required: '>=26', cwd: project })).toEqual({
    report: {
      checks: [
        { id: 'node', status: 'pass' },
        { id: 'project', status: 'pass' },
      ],
    },
    findings: [],
  });
});

it('fails an unsupported Node.js and warns with project.not-found outside a repository', () => {
  const outside = folder();
  expect(doctor({ node: '24.1.0', required: '>=26', cwd: outside })).toEqual({
    report: {
      checks: [
        { id: 'node', status: 'fail' },
        { id: 'project', status: 'warn' },
      ],
    },
    findings: [
      { code: 'node.version-unsupported', severity: 'error', params: { found: '24.1.0', required: '>=26' } },
      { code: 'project.not-found', severity: 'warning', params: { cwd: outside } },
    ],
  });
});
