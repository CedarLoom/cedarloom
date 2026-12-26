import { FileRefused, readFile } from '@cedarloom/config/files';
import { type OwnRuleText, RuleTextFiles, type RuleTexts } from '@cedarloom/core';
import { whole } from './command-output.ts';
import type { Exec } from './command-runner.ts';
import type { Opened } from './opened.ts';
import { errorCode } from './project-files.ts';

const files = (exec: Exec) => whole(exec, 'cedarloom', ['config', 'show', '--json', '--local'], RuleTextFiles);

// The text of a file the command read just before, or the error where it is gone or not readable any more.
const textOf = (file: string): { text: string | null; error: string | null } => {
  try {
    return { text: readFile(file, { link: true }), error: null };
  } catch (error) {
    if (error instanceof FileRefused) return { text: null, error: error.message };
    if (errorCode(error) !== undefined) return { text: null, error: `${file}: ${String(errorCode(error))}` };
    throw error;
  }
};

/** The rule texts a session in the folder of `exec` gets, with the text of each that is in force. */
export const ruleTexts = async (exec: Exec): Promise<Opened<RuleTexts>> => {
  const shown = await files(exec);
  if (!shown.ok) return shown;
  const { instructions, instructionLimit: limit } = shown.value;
  const texts = instructions.map(({ name, file, bytes = null, error = null }) => {
    const read = error === null ? textOf(file) : { text: null, error };
    return { name, file, bytes, error: read.error, text: read.text };
  });
  return { ok: true, value: { limit, texts } };
};

/** The file of the own rule text `name` in the folder of `exec`, as the config names it; one that could not be read is none. */
export const ownRuleText = async (exec: Exec, { name }: OwnRuleText): Promise<Opened<string>> => {
  const shown = await files(exec);
  if (!shown.ok) return shown;
  const found = shown.value.instructions.find((one) => one.name === name && one.bytes !== undefined);
  return found === undefined
    ? { ok: false, refusal: { code: 'rule-text.unknown', params: { name } } }
    : { ok: true, value: found.file };
};
