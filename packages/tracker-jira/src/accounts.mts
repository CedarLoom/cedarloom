#!/usr/bin/env node
// The accounts Jira Cloud shows for emails, for cedarloom doctor: trustedAuthors names an account there by its id.
// Usage: node accounts.mts <email>...
// Prints one JSON object: each email with its account id, null where Jira shows no account with that email to this login. On Data Center,
// which names an account by its username, it asks nothing and prints null. Exit 0; 1 where the read failed.
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Run } from '@cedarloom/contracts/tracker';
import { firstErrorLine, httpClient, httpRunner } from '@cedarloom/providers/tracker/http';
import { help } from '@cedarloom/shared/help';
import { config } from './issues.mts';
import type { JiraUser } from './model.mts';

export function accountIds(emails: string[], run: Run = httpRunner()): Record<string, string | null> | null {
  if (!config().cloud) return null;
  const http = httpClient(run, config);
  // The search also matches display names, which anyone picks for themselves: only an account that shows the email itself counts.
  return Object.fromEntries(emails.map((email) => [email, http.get<JiraUser[]>(`/user/search?query=${encodeURIComponent(email)}&maxResults=100`)
    .find((u) => u?.emailAddress?.toLowerCase() === email.toLowerCase())?.accountId ?? null]));
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)) && !help(import.meta.url, process.argv.slice(2))) {
  try { console.log(JSON.stringify(accountIds(process.argv.slice(2)))); } catch (e) {
    console.error(firstErrorLine(e));
    process.exitCode = 1;
  }
}
