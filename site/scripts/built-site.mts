// Serves the built site on port and opens it in Chrome, for the browser checks of pnpm run a11y.
import {spawn} from 'node:child_process';
import assert from 'node:assert/strict';
import {Launcher} from 'chrome-launcher';
import puppeteer, {type Browser} from 'puppeteer-core';

export async function builtSite(port: number): Promise<{browser: Browser; url: (page: string) => string; close: () => Promise<void>}> {
  const url = (page: string) => `http://localhost:${port}/cedarloom/${page}`;
  assert.equal(await fetch(url('')).then((r) => r.status, () => 0), 0, `port ${port} is taken`);
  const server = spawn('pnpm', ['exec', 'docusaurus', 'serve', '--port', String(port), '--no-open'], {stdio: 'ignore'});
  try {
    for (let tries = 0; ; tries++) {
      if (await fetch(url('')).then((r) => r.ok, () => false)) break;
      assert.ok(tries < 60, 'the site does not serve');
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    const executablePath = process.env.CHROME_PATH ?? Launcher.getFirstInstallation();
    assert.ok(executablePath, 'no Chrome: set CHROME_PATH');
    // --no-sandbox: the pages are the site's own, served from localhost.
    // Every other host is refused at once: a slow badge server must not fail a check.
    const args = ['--no-sandbox', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost'];
    const browser = await puppeteer.launch({executablePath, args, defaultViewport: {width: 1000, height: 700}});
    return {
      browser,
      url,
      close: async () => {
        await browser.close();
        server.kill();
      },
    };
  } catch (e) {
    server.kill();
    throw e;
  }
}
