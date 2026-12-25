import { ownImages } from './images.mts';
import { redactShapes } from './redact.mts';

// The agent line: the last line of every comment a worker or the watcher posts and of every issue body an agent writes. They post under the owner's gh login, so only this line tells their text from the owner's words.
export const AGENT_LINE = '<!-- cedarloom: agent -->';
// The text as it is posted: a token, key or password of a recognizable shape reads [redacted] (redact.mts).
export const agentPost = (text: string): string => `${redactShapes(ownImages(text).text).trimEnd()}\n\n${AGENT_LINE}`;
// A line anywhere counts, so text that moves the line up still reads as agent text.
export const byAgent = (body: string | null | undefined): boolean => (body ?? '').split(/\r?\n/).some((line) => line.trim() === AGENT_LINE);
