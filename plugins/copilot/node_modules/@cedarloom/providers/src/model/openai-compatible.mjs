const openaiCompatible = {
  name: "openai-compatible",
  endpoint: (env) => env["OPENAI_COMPATIBLE_BASE_URL"] ? { baseUrl: env["OPENAI_COMPATIBLE_BASE_URL"], ...env["OPENAI_COMPATIBLE_API_KEY"] ? { key: env["OPENAI_COMPATIBLE_API_KEY"] } : {} } : null,
  ids: "any",
  listed: true
};
export {
  openaiCompatible
};
