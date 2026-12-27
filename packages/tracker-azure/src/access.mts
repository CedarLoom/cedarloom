// The login of the Azure DevOps API: a personal access token as the password of a user without a name. Its paths are whole URLs.
import { type Access, httpError } from '@cedarloom/providers/tracker/http';

export const azureAccess = (): Access => {
  const pat = process.env['AZURE_DEVOPS_EXT_PAT'];
  return { api: '', headers: pat ? { Authorization: `Basic ${Buffer.from(`:${pat}`).toString('base64')}` } : {} };
};

// Runs a request. Azure DevOps sends one without a valid token to its sign-in page, which no request follows.
export const signedIn = <R,>(call: () => R): R => {
  try { return call(); } catch (e) {
    const { status, headers } = e as { status?: number; headers?: Record<string, string> };
    if (status === undefined || status < 300 || status > 399 || !/sign-?in|login/i.test(headers?.['location'] ?? '')) throw e;
    throw httpError(status, 'Azure DevOps asks for a sign-in: the token in AZURE_DEVOPS_EXT_PAT is missing or expired');
  }
};
