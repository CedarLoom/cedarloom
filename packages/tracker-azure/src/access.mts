// The login of the Azure DevOps API: a Microsoft Entra token as a bearer, a personal access token as the password of a user without a
// name. Its paths are whole URLs.
import { type Access, httpError } from '@cedarloom/providers/tracker/http';
import { refusedTokens } from '@cedarloom/providers/tracker/rights';

const held = () => process.env['AZURE_DEVOPS_EXT_PAT'];
// An Entra token is a JWT: base64url parts between dots, the first a JSON object. A personal access token holds no dot.
const ENTRA = /^eyJ[\w-]*\./;

export const azureAccess = (): Access => {
  const token = held();
  return { api: '', headers: token ? { Authorization: ENTRA.test(token) ? `Bearer ${token}` : `Basic ${Buffer.from(`:${token}`).toString('base64')}` } : {} };
};

// Runs a request. Azure DevOps answers one without a valid token with 401 or sends it to its sign-in page, which no request follows:
// the token then goes to refusedTokens.
export const signedIn = <R,>(call: () => R): R => {
  try { return call(); } catch (e) {
    const { status, headers } = e as { status?: number; headers?: Record<string, string> };
    const signIn = status !== undefined && status >= 300 && status <= 399 && /sign-?in|login/i.test(headers?.['location'] ?? '');
    const token = held();
    if (token && (signIn || status === 401)) refusedTokens.add(token);
    if (!signIn) throw e;
    throw httpError(status, 'Azure DevOps asks for a sign-in: the token in AZURE_DEVOPS_EXT_PAT is missing or expired');
  }
};
