import { text } from "node:stream/consumers";
import { runAsk } from "./ask-core.mjs";
const { stdout, stderr, status } = await runAsk(() => text(process.stdin), { argv: process.argv.slice(2) });
if (stderr) process.stderr.write(stderr);
if (stdout) process.stdout.write(stdout);
if (status !== 0) process.exitCode = status;
