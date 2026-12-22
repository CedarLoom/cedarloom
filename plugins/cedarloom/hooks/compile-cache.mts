// Keeps the compiled code of what a hook imports after this file in CedarLoom's state folder, so the next call skips the compiling.
// A static import is compiled before this runs: a hook loads the rest by import(). A cache that fails never fails the hook.
// The code runs in the guard, so only the owner writes the folder (packages/shared/src/state.mts ownerFolders): never a shared temporary folder, and
// none in a sandbox, whose home folder, and so its state folder, the worker writes.
import { chmodSync, mkdirSync } from 'node:fs';
import { enableCompileCache } from 'node:module';
import { join } from 'node:path';
import { stateFolder } from '@cedarloom/shared/state';

if (!process.env['CEDARLOOM_SANDBOX']) {
  try {
    const folder = join(stateFolder(), 'compile-cache');
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    chmodSync(folder, 0o700);
    // shortcut: a plugin update leaves the old version's files; the watcher's daily cleanup can remove them once the folder grows large.
    enableCompileCache(folder);
  } catch { /* the hook compiles its code */ }
}
