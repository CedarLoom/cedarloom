// A fake CLI for the tests: a Node.js script installed the way npm installs one, so a test starts what a user has.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// npm's batch file (npm/cmd-shim), with the path of this Node.js in place of its search for one.
const batch = (name) => [
  '@ECHO off', 'GOTO start', ':find_dp0', 'SET dp0=%~dp0', 'EXIT /b', ':start', 'SETLOCAL', 'CALL :find_dp0',
  `endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "${process.execPath}"  "%dp0%\\${name}.js" %*`, '',
].join('\r\n');

/** Puts the CLI `name`, whose script is `body`, into `folder`; returns the path a lookup in PATH finds. */
export function fakeCli(folder, name, body) {
  mkdirSync(folder, { recursive: true });
  if (process.platform !== 'win32') {
    writeFileSync(join(folder, name), `#!${process.execPath}\n${body}\n`, { mode: 0o755 });
    return join(folder, name);
  }
  writeFileSync(join(folder, `${name}.js`), body);
  writeFileSync(join(folder, name), '#!/bin/sh\nexit 1\n');
  writeFileSync(join(folder, `${name}.CMD`), batch(name));
  return join(folder, `${name}.CMD`);
}

/** The script of a fake cedarloom that answers `capabilities --json` with `output`, and no other command. */
export const answering = (output) => `if (process.argv.slice(2).join(' ') !== 'capabilities --json') process.exit(2);
process.stdout.write(${JSON.stringify(JSON.stringify(output))});`;
