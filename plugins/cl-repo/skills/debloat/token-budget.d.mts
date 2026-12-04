// Types of the token-budget.mjs exports that TypeScript sources import.
export const GIT: string | undefined;
export function gitEnv(): NodeJS.ProcessEnv;
export const NO_FSMONITOR: string[];
export function gitOptions(): { env: NodeJS.ProcessEnv; windowsHide: boolean; timeout: number; killSignal: 'SIGKILL' };
