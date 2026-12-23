const dispatchedWorker = (env) => env["ORCA_STRUCTURED_SESSION"] === "1" && Boolean(env["ORCA_TERMINAL_HANDLE"]?.startsWith("structworker_"));
export {
  dispatchedWorker
};
