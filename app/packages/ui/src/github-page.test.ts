import { describe, expect, it } from 'vitest';
import { APP_REPO_URL, bugReportUrl } from './github-page.ts';

describe('bugReportUrl', () => {
  it('prefills the CedarLoom/app issue form with the current view and loaded versions', () => {
    const url = new URL(bugReportUrl('/inbox', { app: '0.15.0', installed: '0.36.0' }));
    expect(`${url.origin}${url.pathname}`).toBe(`${APP_REPO_URL}/issues/new`);
    expect(url.searchParams.get('labels')).toBe('bug');
    expect(url.searchParams.get('body')).toBe(
      ['## What happened', '', '', '## Environment', '- View: /inbox', '- App: 0.15.0', '- CLI: 0.36.0'].join('\n'),
    );
  });

  it('notes a missing CLI and omits version lines before compat loads', () => {
    const missing = new URL(bugReportUrl('/', { app: '0.15.0', installed: null }));
    expect(missing.searchParams.get('body')).toContain('- CLI: not installed');

    const unloaded = new URL(bugReportUrl('/board', null));
    expect(unloaded.searchParams.get('body')).toBe(
      ['## What happened', '', '', '## Environment', '- View: /board'].join('\n'),
    );
  });
});
