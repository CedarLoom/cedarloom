const LOGIN = 'gh auth login';

/** The command that logs in to GitHub, where gh asks for it in what a command said; null where it does not. */
export const loginCommand = (said: string): string | null => (said.includes(LOGIN) ? LOGIN : null);
