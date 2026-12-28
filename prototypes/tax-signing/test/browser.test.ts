import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';
import { chromium, type Browser } from 'playwright-core';
import { createServer, type ViteDevServer } from 'vite';
import { Uapki } from '../src/uapki.ts';

const path = (p: string) => fileURLToPath(new URL(p, import.meta.url));
let server: ViteDevServer;
let browser: Browser;

before(async () => {
  server = await createServer({ root: path('../web'), server: { port: 0, fs: { allow: [path('..')] } }, logLevel: 'error' });
  await server.listen();
  // CHROMIUM_PATH потрібен, якщо Chromium встановлено не через Playwright.
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
});
after(async () => {
  await browser?.close();
  await server?.close();
});

test('підписує в браузері й нічого не надсилає в мережу', async () => {
  const page = await browser.newPage();
  await page.goto(server.resolvedUrls!.local[0]!);
  await page.waitForLoadState('networkidle');

  const requests: string[] = [];
  page.on('request', (r) => { if (!r.url().startsWith('blob:')) requests.push(r.url()); });
  await page.setInputFiles('#key', path('fixtures/test-diia.p12'));
  await page.setInputFiles('#certs', ['diia-test-sign-7775603.cer', 'diia-test-kep-7775604.cer'].map((f) => path(`fixtures/${f}`)));
  await page.setInputFiles('#document', path('fixtures/report.xml'));
  await page.fill('#password', 'testpassword');
  await page.check('#expired');
  await page.click('button');
  await page.locator('#download').waitFor({ state: 'visible', timeout: 20_000 });
  console.log(await page.textContent('#result'));

  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#download')]);
  const signed = new Uint8Array(readFileSync((await download.path())!));
  // Підпис із браузера незалежно перевіряє Node.js.
  const { data, valid } = await (await Uapki.create()).verify(signed);
  assert.equal(valid, true);
  assert.deepEqual(data, new Uint8Array(readFileSync(path('fixtures/report.xml'))));
  assert.deepEqual(requests, []);
  assert.equal(await page.inputValue('#password'), '');
});
