// The login of the Azure DevOps API: a personal access token as the password of a user without a name. Its paths are whole URLs.
import type { Access } from '@cedarloom/providers/tracker/http';

export const azureAccess = (): Access => {
  const pat = process.env['AZURE_DEVOPS_EXT_PAT'];
  return { api: '', headers: pat ? { Authorization: `Basic ${Buffer.from(`:${pat}`).toString('base64')}` } : {} };
};
