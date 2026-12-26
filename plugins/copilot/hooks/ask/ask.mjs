// hooks/ask/ask.mjs
import { text } from "node:stream/consumers";
await import("../shared/7ZXE4ZPJ.mjs").catch(() => {
});
var { runAsk } = await import("../shared/QFEA5KFB.mjs");
var { stdout, stderr, status } = await runAsk(() => text(process.stdin), { argv: process.argv.slice(2) });
if (stderr) process.stderr.write(stderr);
if (stdout) process.stdout.write(stdout);
if (status !== 0) process.exitCode = status;
