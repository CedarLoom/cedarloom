// The host's answers the watcher keeps in pulls.json for what is only shown (records/page-answers.mts): each under the call that gives
// it, so the cedarloom command takes one in place of the same call.
// of: the state of what it depends on as it was read; a poll that finds it unchanged keeps the answer.
export type HostAnswer = { at: string; value: unknown; of?: string };
export type HostAnswers = Record<string, HostAnswer>;
export const answerKey = (capability: string, operation: string, args: unknown[]) => `${capability} ${operation} ${JSON.stringify(args)}`;
