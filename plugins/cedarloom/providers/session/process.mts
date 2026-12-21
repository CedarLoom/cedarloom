// A session provider's worker processes and job records: a worker's process group and the job.json of each job folder. The plain,
// terminal and orca providers and the watcher read them.
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const JOB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// The job record in root/<job>/job.json.
export const readJob = <T,>(root: string, id: string): T => {
  if (!JOB_ID.test(id)) throw new Error('usage: the job id is no job id start printed');
  return JSON.parse(readFileSync(join(root, id, 'job.json'), 'utf8')) as T;
};
export const writeJob = <T extends { job: string },>(root: string, record: T) => {
  writeFileSync(join(root, record.job, 'job.json.tmp'), `${JSON.stringify(record, null, 2)}\n`);
  renameSync(join(root, record.job, 'job.json.tmp'), join(root, record.job, 'job.json'));
};
