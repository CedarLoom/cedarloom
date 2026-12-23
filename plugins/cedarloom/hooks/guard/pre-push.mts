// Usage, from the pre-push hook of packages/config/src/push-hook.mts: node pre-push.mts '{"project":...,"temporary":[...]}' <address> <folder>, git's lines on stdin
// Exits 1 with the reason where a push of these tags is refused, and where it cannot tell.
try {
  await import('@cedarloom/shared/compile-cache').catch(() => {});
  const { readFileSync } = await import('node:fs');
  const { refusedPush } = await import('@cedarloom/guard/pushed-refs');
  const [session = '', address = '', folder = ''] = process.argv.slice(2);
  const reason = await refusedPush(readFileSync(0, 'utf8'), address, JSON.parse(session), folder);
  if (reason !== null) {
    process.stderr.write(`${reason}\n`);
    process.exitCode = 1;
  }
} catch (error) {
  process.stderr.write(`CedarLoom guard could not check this push (${(error as Error).message}), so it is refused.\n`);
  process.exitCode = 1;
}
