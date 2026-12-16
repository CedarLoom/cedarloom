// A maker's or a gateway's hosted API as a model provider (contract.mts): configured where its key variable is set, the one OpenCode
// reads too. It is no provider of the contract itself.
import type { ModelProvider } from './contract.mts';

export const hosted = (name: string, key: string, baseUrl: string, ids: Record<string, string>): ModelProvider =>
  ({ name, experimental: true, endpoint: (env) => (env[key] ? { baseUrl, key: env[key] } : null), ids });
