// The config a hook reads first, loaded inside its error handling: config.mts is imported here, not at the hook's start, so a module
// that fails to load is caught like a config that cannot be resolved.
export async function hookConfig(hook: string) {
  try {
    const config = await import('../skills/workflow/config.mts');
    return { config, settings: config.hookSettings() };
  } catch (error) {
    const reason = (error instanceof Error ? error.message : String(error)).split('\n')[0];
    // warning, with the error, is for the user (systemMessage) and stderr; notice, a fixed line, is for the model.
    const warning = `cedarloom: the ${hook} hook could not load its config: ${reason}`;
    process.stderr.write(`${warning}\n`);
    return { warning, notice: `CedarLoom: the ${hook} hook could not load its config; the user sees the error.` };
  }
}
