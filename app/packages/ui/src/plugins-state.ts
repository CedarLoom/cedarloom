import { ExtensionId, isExtensionGitUrl } from '@cedarloom/core';

/** Whether the Add from URL form holds both a valid git URL and a typed extension id. */
export const canInstallFromUrl = (url: string, typedId: string): boolean =>
  isExtensionGitUrl(url.trim()) && ExtensionId.safeParse(typedId.trim()).success;

/** First twelve characters of a commit hash, or null when absent. */
export const shortCommit = (commit: string | undefined): string | null =>
  commit === undefined || commit === '' ? null : commit.slice(0, 12);
