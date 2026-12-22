// The arguments of the commands that list the watcher's records; the plugin's script checks the --since value.
import { scan } from './arguments.mts';

export const recordArgs = (name: string, args: string[]) => scan(args, { json: { multiple: true }, since: { value: 'text', multiple: true } }, `${name} [--json] [--since <number>m|h|d or a date]`).forwarded();
