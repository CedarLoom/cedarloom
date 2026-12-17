// Node.js 22 strips the types of every .mts file a process loads, and its compile cache keeps no stripped source: each plugin script a
// test spawns spent most of its start stripping the same files again. This load hook keeps the stripped source by content hash in
// CL_TS_STRIP_CACHE, a folder of one test run. plugin-test-env.mjs registers it on Node.js 22 alone, for the test process and, by
// NODE_OPTIONS, its children.
import { createHash } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = process.env.CL_TS_STRIP_CACHE;
if (!dir) throw new Error('ts-strip-cache.mjs: CL_TS_STRIP_CACHE is not set');

function strip(source) {
  // stripTypeScriptTypes warns that it is experimental: a child's stderr a test reads stays as Node.js's own type stripping leaves it.
  const { emitWarning } = process;
  process.emitWarning = (warning, ...rest) => {
    if (!(rest[0] === 'ExperimentalWarning' && String(warning).includes('stripTypeScriptTypes'))) emitWarning.call(process, warning, ...rest);
  };
  try {
    return stripTypeScriptTypes(source);
  } finally {
    process.emitWarning = emitWarning;
  }
}

registerHooks({
  load(url, context, next) {
    // Node.js strips no file under node_modules: those go to its own loader, which refuses them.
    if (!url.startsWith('file:') || !url.endsWith('.mts') || url.includes('/node_modules/')) return next(url, context);
    const source = readFileSync(fileURLToPath(url), 'utf8');
    const file = join(dir, `${createHash('sha256').update(source).digest('hex')}.mjs`);
    let stripped;
    try {
      stripped = readFileSync(file, 'utf8');
    } catch {
      stripped = strip(source);
      // Written whole, then renamed: a process reading it in parallel finds the full file or none. A file not kept costs a later
      // process the strip again, never this import.
      try {
        writeFileSync(`${file}.${process.pid}`, stripped);
        renameSync(`${file}.${process.pid}`, file);
      } catch { /* not kept */ }
    }
    return { format: 'module', source: stripped, shortCircuit: true };
  },
});
