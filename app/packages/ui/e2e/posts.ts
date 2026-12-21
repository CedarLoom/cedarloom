import { AttentionMark } from '@cedarloom/core';
import type { Page, Request } from '@playwright/test';
import type { Answers, Reply } from './fixtures.ts';

// The owner's marks as `cedarloom attention` keeps them: GET lists them, POST marks entries seen or resolved or restores
// them, each at the test's clock; `sent` keeps each POST's body.
export const marksStore = (markedAt: string): { answers: Answers; sent: unknown[] } => {
  let marks: { id: string; state: string; at: string }[] = [];
  const sent: unknown[] = [];
  const post = (request: Request): Reply => {
    const { action, ids } = AttentionMark.parse(request.postDataJSON());
    sent.push({ action, ids });
    const kept = marks.filter(({ id }) => !ids.includes(id));
    marks =
      action === 'restore'
        ? kept
        : [...kept, ...ids.map((id) => ({ id, state: action === 'seen' ? 'seen' : 'resolved', at: markedAt }))];
    return [200, { marks }];
  };
  return { answers: { 'GET /api/attention': () => [200, { marks }], 'POST /api/attention': post }, sent };
};

// The path of each POST the page sends from now on, but the session's own.
export const postedPaths = (page: Page): string[] => {
  const paths: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && !request.url().endsWith('/api/session'))
      paths.push(new URL(request.url()).pathname);
  });
  return paths;
};

// The path and body of each POST the page sends, in order.
export const postsOf = (page: Page): unknown[] => {
  const sent: unknown[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST') sent.push([new URL(request.url()).pathname, request.postDataJSON()]);
  });
  return sent;
};
