import { ownImages } from './images.mts';
import { redactShapes } from './redact.mts';

// The agent line: the last line of every comment a worker or the watcher posts and of every issue body an agent writes. They post under the owner's gh login, so only this line tells their text from the owner's words.
export const AGENT_LINE = '<!-- cedarloom: agent -->';
// The text as it is posted: a token, key or password of a recognizable shape reads [redacted] (redact.mts).
export const agentPost = (text: string): string => `${redactShapes(ownImages(text).text).trimEnd()}\n\n${AGENT_LINE}`;
// The outside line: text of another service, which a script posts under the owner's login. Only the owner removes it, once they read the text.
export const OUTSIDE_LINE = '<!-- cedarloom: outside -->';
// A line anywhere counts, so text that moves the line up still reads as agent or outside text.
const holds = (body: string | null | undefined, mark: string): boolean => (body ?? '').split(/\r?\n/).some((line) => line.trim() === mark);
export const byAgent = (body: string | null | undefined): boolean => holds(body, AGENT_LINE);
export const fromOutside = (body: string | null | undefined): boolean => holds(body, OUTSIDE_LINE);
