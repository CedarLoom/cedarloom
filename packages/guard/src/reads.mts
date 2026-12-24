// Whether a call only reads, by its program and git's subcommand.
import { program } from '@cedarloom/config/guard-names';
import { IN_FOLDER } from './unwrap.mts';

// A shell command that names an owner's file passes only when every call reads and no output goes to a file: a redirect other than to
// another descriptor or /dev/null counts as a write.
const READERS = new Set(['cat', 'head', 'tail', 'less', 'more', 'grep', 'egrep', 'rg', 'wc', 'ls', 'stat', 'file', 'jq', 'diff', 'cmp', 'shasum', 'sha256sum', 'md5', 'md5sum', 'test', '[', 'realpath', 'readlink', 'dirname', 'basename', 'echo', 'printf', 'cd', 'true', 'false', IN_FOLDER]);
// git's subcommands that only read, without --output, which writes the diff to a file.
const GIT_READS = new Set(['diff', 'log', 'show', 'status', 'blame', 'grep', 'ls-files']);
export const reads = (words: string[]) => READERS.has(program(words[0] ?? '')) || (program(words[0] ?? '') === 'git' && GIT_READS.has(words.slice(1).find((w) => !w.startsWith('-')) ?? '') && !words.some((w) => w.startsWith('--output')));
