const hosted = (name, key, baseUrl, ids, probe) => ({ name, endpoint: (env) => env[key] ? { baseUrl, key: env[key] } : null, ids, ...probe ? { probe } : {} });
export {
  hosted
};
