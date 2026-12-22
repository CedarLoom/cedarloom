import { createHash } from 'node:crypto';

// A signed-in account as the usage scan and the bench name it: the first 12 hex digits of the SHA-256 of its uuid.
export const accountHash = (uuid: string) => createHash('sha256').update(uuid).digest('hex').slice(0, 12);
