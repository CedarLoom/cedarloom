// Whether an environment is that of a worker Orca dispatched. Orca sets ORCA_STRUCTURED_SESSION=1 for every session it starts and the
// handle structworker_<id> only for a dispatched one, so the owner's chat and a coordinator stay attended (docs/agents/orca.md).
export const dispatchedWorker = (env: NodeJS.ProcessEnv): boolean => env['ORCA_STRUCTURED_SESSION'] === '1' && Boolean(env['ORCA_TERMINAL_HANDLE']?.startsWith('structworker_'));
