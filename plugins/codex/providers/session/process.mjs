import { readFileSync } from "node:fs";
import { join } from "node:path";
import { writeFileAtomic } from "../../shared/atomic-write.mjs";
const JOB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const readJob = (root, id) => {
  if (!JOB_ID.test(id)) throw new Error("usage: the job id is no job id start printed");
  return JSON.parse(readFileSync(join(root, id, "job.json"), "utf8"));
};
const writeJob = (root, record) => {
  writeFileAtomic(join(root, record.job, "job.json"), `${JSON.stringify(record, null, 2)}
`);
};
export {
  JOB_ID,
  readJob,
  writeJob
};
