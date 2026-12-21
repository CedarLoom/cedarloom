import { z } from 'zod';
import { Finding } from './finding.ts';

/** The checks of this installation; the findings carry the details of each failed check. */
export const DoctorReport = z.strictObject({
  checks: z.array(
    z.strictObject({
      id: z.enum(['node']),
      status: z.enum(['pass', 'warn', 'fail']),
    }),
  ),
});
export type DoctorReport = z.infer<typeof DoctorReport>;

// The bodies of the local server's routes.
export const DoctorResult = DoctorReport.extend({ findings: z.array(Finding) });
