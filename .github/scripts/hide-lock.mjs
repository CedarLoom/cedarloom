// Keeps a test process off the lock an administrator put on the guard of this machine (docs/plugins/guard.md#lock-the-guard), whose settings
// would decide the rules the tests switch: for this process the lock's folder and the settings of the agents that run it are not there.
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { LOCK_FOLDER } from '../../packages/hosts/src/host.mts';
import { HOSTS } from '../../packages/hosts/src/registry.mts';

const { existsSync, readFileSync } = fs;
const settings = Object.values(HOSTS).flatMap(({ lock }) => lock?.file(process.platform) ?? []);
fs.existsSync = (path) => path !== LOCK_FOLDER && existsSync(path);
fs.readFileSync = (path, options) => {
  if (settings.includes(path)) throw Object.assign(new Error(`ENOENT: no such file or directory, open '${path}'`), { code: 'ENOENT' });
  return readFileSync(path, options);
};
syncBuiltinESMExports();
