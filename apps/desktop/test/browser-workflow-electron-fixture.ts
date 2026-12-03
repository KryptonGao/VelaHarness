import assert from 'node:assert/strict';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { nativeImage } from 'electron';
import type { BrowserReplResult } from '../src/main/browser-repl';

export function serveBrowserWorkflowFixture(req: IncomingMessage, res: ServerResponse) {
  switch (req.url?.split('?')[0]) {
    case '/workflow':
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><title>UI workflow fixture</title><style>
        body { margin: 0; height: 1800px; background: #fff; }
        footer { position: absolute; top: 1600px; height: 200px; width: 100%; background: #00ff00; }
      </style><button onclick="alert('Notice'); window.noticeClosed = true">Notice</button>
      <button onclick="window.choice = confirm('Continue?')">Confirm choice</button>
      <button onclick="window.answer = prompt('Report name?', 'untitled')">Name report</button><footer></footer>
      <script src="/workflow-script.js?private=script-token"></script>`);
      return true;
    case '/workflow-script.js':
      res.writeHead(200, { 'Content-Type': 'text/javascript' });
      res.end('function delayedFrame() { const until = performance.now() + 85; while (performance.now() < until) {} }');
      return true;
    case '/diagnostic-redirect':
      res.writeHead(302, { Location: '/diagnostic-result?private=value' }); res.end(); return true;
    case '/diagnostic-result':
      res.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }); res.end('diagnostic payload'); return true;
    default: return false;
  }
}

export async function runBrowserWorkflowSmoke(execute: (code: string) => Promise<BrowserReplResult>, base: string) {
  const run = async (code: string) => {
    const result = await execute(`await (async () => {${code}})()`);
    const text = result.content.flatMap(item => item.type === 'text' ? [item.text] : []).join('\n');
    assert.equal(result.isError, false, text);
    return { text, images: result.content.flatMap(item => item.type === 'image' ? [nativeImage.createFromBuffer(Buffer.from(item.data, 'base64'))] : []) };
  };
  const snapshot = await run(`await tab.goto(${JSON.stringify(base + '/workflow')});nodeRepl.write((await tab.snapshot()).text);`);
  assert.match(snapshot.text, /Name report/);
  const captures = await run(`await tab.scroll({x:0,y:200});
    nodeRepl.emitImage(await tab.screenshot({clip:{x:25,y:1710,width:40,height:35}}));
    nodeRepl.emitImage(await tab.screenshot({fullPage:true}));
    nodeRepl.write(await tab.evaluate('({scrollY, dpr:devicePixelRatio, width:document.documentElement.scrollWidth})'));`);
  const { scrollY, dpr, width } = JSON.parse(captures.text);
  assert.equal(scrollY, 200, 'captures leave the page scrolled to its original position');
  const [clip, full] = captures.images;
  assert.equal(captures.images.length, 2);
  assert.deepEqual(clip.getSize(), { width: Math.round(40 * dpr), height: Math.round(35 * dpr) });
  assert.deepEqual(full.getSize(), { width: Math.round(width * dpr), height: Math.round(1800 * dpr) });
  assert.deepEqual([...clip.toBitmap().subarray(0, 4)], [0, 255, 0, 255], 'clip shows the offscreen footer');
  const fullPixels = full.toBitmap();
  const topOffset = 4 * Math.floor(100 * dpr) * full.getSize().width;
  assert.deepEqual([...fullPixels.subarray(topOffset, topOffset + 4)], [255, 255, 255, 255]);
  const footerOffset = 4 * (Math.floor(1750 * dpr) * full.getSize().width + Math.floor(25 * dpr));
  assert.deepEqual([...fullPixels.subarray(footerOffset, footerOffset + 4)], [0, 255, 0, 255]);
  console.log('PASS clipped/full-page PNG dimensions, offscreen pixels and unchanged scroll');

  for (const [name, type, response, value] of [
    ['Notice', 'alert', 'accept', true], ['Confirm choice', 'confirm', 'dismiss', false], ['Confirm choice', 'confirm', 'accept', true],
  ] as const) {
    const handled = await run(`{const [dialog] = await Promise.all([
      tab.dialogs.waitFor({timeout:2500}).then(async info => {await tab.dialogs.${response}(info.id); return info}),
      tab.query({role:'button',name:${JSON.stringify(name)}}).click()]);
      nodeRepl.write({dialog, closed:await tab.dialogs.current(), choice:await tab.evaluate('${type === 'alert' ? 'window.noticeClosed' : 'window.choice'}')});}`);
    const record = JSON.parse(handled.text);
    assert.equal(record.dialog.type, type); assert.equal(record.dialog.message, type === 'alert' ? 'Notice' : 'Continue?');
    assert.equal(record.choice, value); assert.equal(record.closed, null);
  }
  for (const answer of ['quarterly', null]) {
    const options = answer === null ? { accept: false } : { accept: true, promptText: answer };
    const handled = await run(`{await tab.evaluate('window.originalPrompt = window.prompt; void 0');
      const info = await tab.dialogs.withPrompt(${JSON.stringify(options)}, () => tab.query({role:'button',name:'Name report'}).click());
      nodeRepl.write({info, page:await tab.evaluate('({answer:window.answer, restored:prompt===originalPrompt})')});}`);
    assert.deepEqual(JSON.parse(handled.text), { info: { type: 'prompt', message: 'Report name?', defaultPrompt: 'untitled' }, page: { answer, restored: true } });
  }
  console.log('PASS native alert/confirm and one-shot prompt acceptance, dismissal and restoration');

  const response = await run(`{const since = (await tab.network()).cursor;
    await tab.evaluate('fetch("/diagnostic-redirect?token=private").then(response=>response.text())');
    let entries; for (let attempt=0; attempt<40; attempt++) {
      entries=(await tab.network({since})).entries.filter(entry=>entry.url?.includes('/diagnostic-'));
      if (entries.some(entry=>entry.status===200 && entry.encodedDataLength>0)) break;
      await new Promise(resolve=>setTimeout(resolve,25));
    }
    nodeRepl.write({entries,layout:await tab.diagnostics.layout()});}`);
  const { entries, layout } = JSON.parse(response.text);
  assert.deepEqual(entries.map((entry: { status: number }) => entry.status), [302, 200]);
  assert.doesNotMatch(JSON.stringify(entries), /token=|private=value/);
  assert.ok(entries[1].encodedDataLength > 0 && entries[1].protocol);
  assert.equal(layout.contentSize.height, 1800);
  const trace = await run(`{const [captured]=await Promise.all([tab.performance.trace({durationMs:650}), (async () => {
    await new Promise(resolve=>setTimeout(resolve,150)); await tab.evaluate('Boolean(requestAnimationFrame(delayedFrame))');
  })()]); nodeRepl.write({sampled:captured.frames.length, coverage:captured.coverage, scripts:captured.longAnimationFrames.flatMap(frame=>frame.scripts)});}`);
  const samples = JSON.parse(trace.text);
  assert.ok(['sampled', 'insufficient-samples', 'no-samples', 'unavailable'].includes(samples.coverage.frameSampling));
  if (samples.coverage.visibility === 'visible' && samples.coverage.frameSampling === 'sampled' && samples.coverage.longAnimationFrames === 'observed') {
    assert.ok(samples.scripts.some((script: {functionName?: string; durationMs: number; sourceUrl?: string}) =>
      script.functionName === 'delayedFrame' && script.durationMs >= 50 && script.sourceUrl === base + '/workflow-script.js'), JSON.stringify(samples));
  }
  assert.doesNotMatch(trace.text, /script-token/);
  console.log('PASS real network redirect, response metadata, CSS layout and tab-scoped performance trace');
}
