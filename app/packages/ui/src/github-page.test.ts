import { describe, expect, it } from 'vitest';
import { githubPages } from './fixtures/pages.ts';
import { bugReportInfo, detectOs, issueUrl, linksOf, releaseNotesUrl } from './github-page.ts';

const GITLAB = 'https://git.example.com/acme/tools';

describe('project links', () => {
  it('leads to the host of a project elsewhere', () => {
    const links = linksOf({
      'acme/tools': {
        repository: GITLAB,
        issue: `${GITLAB}/-/issues/{number}`,
        pullRequest: `${GITLAB}/-/merge_requests/{number}`,
        item: null,
        commit: `${GITLAB}/-/commit/{sha}`,
        rules: `${GITLAB}/-/settings/repository`,
      },
      PROJ: {
        repository: null,
        issue: 'https://jira.example.com/browse/PROJ-{number}',
        pullRequest: null,
        item: 'https://jira.example.com/browse/PROJ-{number}',
        commit: null,
        rules: null,
      },
    });
    expect(links.reference('PROJ-5', 'issue')).toBe('https://jira.example.com/browse/PROJ-5');
    expect(links.page('acme/tools', null)).toBe('https://git.example.com/acme/tools');
    expect(links.page('Acme/Tools', 12, 'issue')).toBe('https://git.example.com/acme/tools/-/issues/12');
    expect(links.page('acme/tools', 12, 'pullRequest')).toBe('https://git.example.com/acme/tools/-/merge_requests/12');
    expect(links.reference('acme/tools#12')).toBeNull();
    expect(links.owner('acme')).toBe('https://git.example.com/acme');
    expect(links.blocker('acme/tools', 'acme/other#3')).toBe('https://git.example.com/acme/other/-/issues/3');
  });

  it('keeps the links of a project on github.com', () => {
    const links = linksOf(githubPages('acme/site'));
    expect(links.owner('acme')).toBe('https://github.com/acme');
    expect(links.page('acme/site', null)).toBe('https://github.com/acme/site');
    expect(links.reference('acme/site#12')).toBe('https://github.com/acme/site/issues/12');
    expect(links.reference('acme/site#12', 'pullRequest')).toBe('https://github.com/acme/site/pull/12');
    expect(links.blocker('acme/site', '#3')).toBe('https://github.com/acme/site/issues/3');
    expect(links.blocker('acme/site', 'other/repo#3')).toBe('https://github.com/other/repo/issues/3');
  });

  it('gives no link for an unknown address', () => {
    const links = linksOf(githubPages('acme/site'));
    expect(links.page('other/repo', 1)).toBeNull();
    expect(links.reference('not-a-repo')).toBeNull();
    expect(links.reference('PROJ-5')).toBeNull();
    expect(links.owner('other')).toBeNull();
    expect(links.blocker('other/repo', '#1')).toBeNull();
  });
});

describe('release notes and bug reports', () => {
  it('links What is new to the installed version tag or falls back to releases', () => {
    expect(releaseNotesUrl('0.15.0')).toBe('https://github.com/CedarLoom/cedarloom/releases/tag/v0.15.0');
    expect(releaseNotesUrl('v0.16.1-rc.1')).toBe('https://github.com/CedarLoom/cedarloom/releases/tag/v0.16.1-rc.1');
    expect(releaseNotesUrl(null)).toBe('https://github.com/CedarLoom/cedarloom/releases');
    expect(releaseNotesUrl('')).toBe('https://github.com/CedarLoom/cedarloom/releases');
    expect(releaseNotesUrl('dev')).toBe('https://github.com/CedarLoom/cedarloom/releases');
  });

  it('maps navigator details to a coarse OS name only', () => {
    expect(detectOs({ userAgentData: { platform: 'macOS' } })).toBe('macOS');
    expect(detectOs({ platform: 'Win32' })).toBe('Windows');
    expect(detectOs({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64)' })).toBe('Linux');
    expect(detectOs(null)).toBe('unknown');
  });

  it('prefills the bug report form with safe version and environment fields only', () => {
    const url = new URL(
      issueUrl(bugReportInfo({ status: 'ok', app: '0.15.0', version: '0.41.0' }, 'running', 'macOS')),
    );
    expect(url.searchParams.get('version')).toBe('0.15.0');
    const body = url.searchParams.get('environment') ?? '';
    expect(body).toContain('- App: 0.15.0');
    expect(body).toContain('- CedarLoom: 0.41.0');
    expect(body).toContain('- OS: macOS');
    expect(body).toContain('- Watcher: running');
    expect(body).not.toContain('View:');
    expect(body).not.toContain('/');
  });

  it('marks uninstalled CLI and unknown loading state cleanly', () => {
    const missing = new URL(
      issueUrl(bugReportInfo({ status: 'missing', app: '0.15.0', version: null }, 'stopped', 'Linux')),
    );
    expect(missing.searchParams.get('environment')).toContain('- CedarLoom: not installed');
    const unread = new URL(
      issueUrl(bugReportInfo({ status: 'unknown', app: '0.15.0', version: null }, 'stopped', 'Linux')),
    );
    expect(unread.searchParams.get('environment')).toContain('- CedarLoom: unknown');
    const loading = new URL(issueUrl(bugReportInfo(null, 'unknown', 'unknown')));
    expect(loading.searchParams.get('environment')).toContain('- App: unknown');
    expect(loading.searchParams.get('environment')).toContain('- CedarLoom: unknown');
    expect(loading.searchParams.get('environment')).toContain('- Watcher: unknown');
  });
});
