import { useMutation } from '@tanstack/react-query';
import { type Answer, refusalText } from './load.tsx';

/** A request that was refused; its message says why. */
export class Refused extends Error {}

/** The data of `answer`; throws its refusal. */
export const accepted = <T>(answer: Answer<T>): T => {
  if (!answer.response.ok || answer.data === undefined) throw new Refused(refusalText(answer.error));
  return answer.data;
};

/** What a failed request says: its refusal, else that the server could not be reached. */
export const errorText = (error: Error): string => (error instanceof Refused ? error.message : refusalText(undefined));

/**
 * The one way a view sends a request: `send` runs `request` and says whether it answered, `sending` while it runs,
 * then `data` it gave or `error`, its refusal. `retry` sends the last one again, `reset` forgets it.
 */
export const useRequest = <V = void, T = unknown>(request: (variables: V) => Promise<T>) => {
  const { mutate, mutateAsync, reset, isPending, isIdle, error, data, variables, submittedAt } = useMutation({
    mutationFn: request,
    // As for reads: the server runs on this machine, so the browser's online state never holds a request.
    networkMode: 'always',
    onError: (failed) => {
      if (!(failed instanceof Refused)) reportError(failed);
    },
  });
  return {
    sending: isPending,
    error: error === null ? null : errorText(error),
    data,
    /** What the last request was sent with, and when. */
    variables,
    submittedAt,
    send: (next: V): Promise<boolean> =>
      mutateAsync(next).then(
        () => true,
        () => false,
      ),
    retry: () => {
      if (!isIdle) mutate(variables);
    },
    reset,
  };
};
