// The config loader as a script of the plugin's folder, for the SessionStart hook and the skills; packages/config/src/config.mts names its arguments.
await import('@cedarloom/shared/compile-cache').catch(() => {});
const { runCommand } = await import('@cedarloom/config/config');
runCommand();
