import assert from 'node:assert/strict';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { BrowserReplResult } from '../src/main/browser-repl';

const pagePath = '/browser-downloads-fixture';
const redirectPath = `${pagePath}/redirect`;
const filePath = `${pagePath}/export.csv`;
const payload = 'name,total\nVela,42\n';

export function serveBrowserDownloadsFixture(req: IncomingMessage, res: ServerResponse): boolean {
  switch (req.url) {
    case pagePath:
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><title>Download fixture</title><a href="${redirectPath}">Export CSV</a>`);
      return true;
    case redirectPath:
      res.writeHead(302, { Location: filePath });
      res.end();
      return true;
    case filePath:
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': "attachment; filename*=UTF-8''Vela%20export.csv",
        'Content-Length': Buffer.byteLength(payload),
      });
      res.end(payload);
      return true;
    default:
      return false;
  }
}

export async function runBrowserDownloadsSmoke(execute: (code: string) => Promise<BrowserReplResult>, base: string): Promise<void> {
  const page = JSON.stringify(new URL(pagePath, base).href);
  const redirect = JSON.stringify(new URL(redirectPath, base).href);
  const file = JSON.stringify(new URL(filePath, base).href);
  const result = await execute(`await (async () => {
    const assert = require('node:assert/strict');
    const { readFileSync, existsSync } = require('node:fs');
    const browser = await agent.browsers.get('iab');
    const exportTab = await browser.tabs.open('about:blank');
    let completedPath;
    try {
      await exportTab.goto(${page});
      assert.equal((await exportTab.downloads.list()).length, 0);
      const { id } = await exportTab.downloads.arm({ url: ${redirect} });
      await exportTab.query({ role: 'link', name: 'Export CSV' }).click();
      const result = await exportTab.downloads.waitFor(id, { timeoutMs: 4500 });
      assert.equal(result.status, 'completed', JSON.stringify(result));
      assert.equal(result.id, id);
      assert.equal(result.url, ${file});
      assert.equal(result.filename, 'Vela export.csv');
      completedPath = result.path;
      assert.equal(readFileSync(completedPath, 'utf8'), ${JSON.stringify(payload)});
      const listed = await exportTab.downloads.list();
      assert.equal(listed.length, 1);
      assert.deepEqual(listed[0], result);
    } finally {
      await browser.tabs.close(exportTab.id);
    }
    assert.equal(existsSync(completedPath), false);
    nodeRepl.write('managed download passed');
  })()`);
  const output = result.content.flatMap(entry => entry.type === 'text' ? [entry.text] : []).join('\n');
  assert.ok(!result.isError, output);
  assert.match(output, /managed download passed/);
}
