// A session provider's job records: the job.json of each job folder. The plain, terminal and orca providers and the watcher read them.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeFileAtomic } from '@cedarloom/shared/atomic-write';

export const JOB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// The job record in root/<job>/job.json.
export const readJob = <T,>(root: string, id: string): T => {
  if (!JOB_ID.test(id)) throw new Error('usage: the job id is no job id start printed');
  return JSON.parse(readFileSync(join(root, id, 'job.json'), 'utf8')) as T;
};
export const writeJob = <T extends { job: string },>(root: string, record: T) => {
  writeFileAtomic(join(root, record.job, 'job.json'), `${JSON.stringify(record, null, 2)}\n`);
};
