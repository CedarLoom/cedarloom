#!/usr/bin/env node
// Runs one allowlisted hook from the pinned @dietrichgebert/ponytail package.
import { spawnSync } from 'node:child_process';
import {
  ALLOWED_HOOKS,
  isAllowedHook,
  PINNED_PONYTAIL_VERSION,
  PONYTAIL_PACKAGE_NAME,
  resolvePonytailHook,
  resolvePonytailPackage,
} from './resolve.mts';

function run(): number {
  const hookArg = process.argv[2] ?? '';
  if (!isAllowedHook(hookArg)) {
    process.stderr.write(`usage: run.mts <${ALLOWED_HOOKS.join('|')}>\n`);
    return 2;
  }
  const pkg = resolvePonytailPackage();
  if (pkg === null) {
    process.stderr.write(
      `Cannot find pinned ${PONYTAIL_PACKAGE_NAME}@${PINNED_PONYTAIL_VERSION}. Install ${PONYTAIL_PACKAGE_NAME}@${PINNED_PONYTAIL_VERSION} or set PONYTAIL_PACKAGE_DIR.\n`,
    );
    return 1;
  }
  const hookPath = resolvePonytailHook(pkg.root, hookArg);
  const result = spawnSync(process.execPath, [hookPath], {
    stdio: 'inherit',
    shell: false,
    env: { ...process.env, CLAUDE_PLUGIN_ROOT: pkg.root },
  });
  if (result.error) throw result.error;
  if (result.signal !== null) {
    process.stderr.write(`ponytail hook ${hookArg} terminated by signal ${result.signal}\n`);
    return 1;
  }
  return result.status ?? 1;
}

try {
  process.exitCode = run();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
}
