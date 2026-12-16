// PreToolUse guard entrypoint: always runs when started or imported; implementation lives in guard-core.mts.
import { text } from 'node:stream/consumers';
import { runGuard } from './guard-core.mts';

const { stdout, stderr } = await runGuard(() => text(process.stdin), { argv: process.argv.slice(2) });
if (stderr) process.stderr.write(stderr);
if (stdout) process.stdout.write(stdout);
