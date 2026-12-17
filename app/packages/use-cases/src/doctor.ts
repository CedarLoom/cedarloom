import { type DoctorReport, type Finding, nodeSupported } from '@cedarloom/core';

export interface DoctorRequest {
  /** The running Node.js version, as process.versions.node gives it. */
  node: string;
  /** The supported range, as the package's engines.node gives it: sets of ">=" and "<" comparators joined by "||". */
  required: string;
}

/** Checks this installation; the findings carry the details of each failed check. */
export const doctor = ({ node, required }: DoctorRequest): { report: DoctorReport; findings: Finding[] } => {
  const findings: Finding[] = nodeSupported(node, required)
    ? []
    : [{ code: 'node.version-unsupported', severity: 'error', params: { found: node, required } }];
  return { report: { checks: [{ id: 'node', status: findings.length === 0 ? 'pass' : 'fail' }] }, findings };
};
