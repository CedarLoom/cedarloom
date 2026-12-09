import { type DoctorReport, type Finding, nodeSupported } from '@cedarloom/core';
import { projectRoot } from './project-root.ts';

export interface DoctorRequest {
  /** The running Node.js version, as process.versions.node gives it. */
  node: string;
  /** The supported range, as the package's engines.node gives it: sets of ">=" and "<" comparators joined by "||". */
  required: string;
  cwd: string;
}

/** Checks this installation and the project of cwd; the findings carry the details of each failed check. */
export const doctor = ({ node, required, cwd }: DoctorRequest): { report: DoctorReport; findings: Finding[] } => {
  const nodeFindings: Finding[] = nodeSupported(node, required)
    ? []
    : [{ code: 'node.version-unsupported', severity: 'error', params: { found: node, required } }];
  const root = projectRoot(cwd);
  const projectFindings: Finding[] = typeof root === 'string' ? [] : [{ ...root, severity: 'warning' }];
  const report: DoctorReport = {
    checks: [
      { id: 'node', status: nodeFindings.length === 0 ? 'pass' : 'fail' },
      { id: 'project', status: projectFindings.length === 0 ? 'pass' : 'warn' },
    ],
  };
  return { report, findings: [...nodeFindings, ...projectFindings] };
};
