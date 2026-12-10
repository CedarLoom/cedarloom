// The config a hook reads first, loaded inside its error handling: config.mts is imported here, not at the hook's start, so a module
// that fails to load is caught like a config that cannot be resolved. Either gives a warning, and the hook runs on its defaults.
export async function hookConfig(hook: string) {
  let reason: string;
  try {
    const config = await import('../skills/workflow/config.mts');
    const settings = config.hookSettings();
    if (settings.error === undefined) return { config, settings };
    reason = settings.error;
  } catch (error) {
    reason = error instanceof Error ? error.message : String(error);
  }
  // warning, with the error, is for the user (systemMessage) and stderr; notice, a fixed line, is for the model.
  const warning = `cedarloom: the ${hook} hook could not load its config: ${reason.split('\n')[0]}`;
  process.stderr.write(`${warning}\n`);
  return { warning, notice: `CedarLoom: the ${hook} hook could not load its config and ran on its defaults; its warning names the error.` };
}
