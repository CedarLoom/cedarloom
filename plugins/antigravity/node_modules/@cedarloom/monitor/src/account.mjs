import { createHash } from "node:crypto";
const accountHash = (uuid) => createHash("sha256").update(uuid).digest("hex").slice(0, 12);
export {
  accountHash
};
