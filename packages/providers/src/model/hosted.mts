// A maker's or a gateway's hosted API as a model provider (contract.mts): configured where its key variable is set, the one OpenCode
// reads too. It is no provider of the contract itself.
import type { ModelProvider } from '@cedarloom/contracts/model';

export const hosted = (name: string, key: string, baseUrl: string, ids: Record<string, string>, probe?: string): ModelProvider =>
  ({ name, endpoint: (env) => (env[key] ? { baseUrl, key: env[key] } : null), ids, ...(probe ? { probe } : {}) });
