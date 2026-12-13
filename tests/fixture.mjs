import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
export const output = resolve('.test-output');
export const extension = resolve(process.env.TEST_PACKAGED === '1' ? '.test-output/v1.1.0' : 'extension');

export async function until(test, description, timeout = 10000) {
  const start = Date.now();
  let result;
  do {
    result = await test();
    if (result) return result;
    await delay(60);
  } while (Date.now() - start < timeout);
  throw new Error('Timed out: ' + description);
}

export async function withExtension(channel, run, extensionPath = extension) {
  await mkdir(output, { recursive: true });
  const context = await chromium.launchPersistentContext('', {
    channel, headless: true, chromiumSandbox: true, locale: 'zh-CN',
    viewport: { width: 1000, height: 720 },
    ignoreDefaultArgs: ['--disable-extensions'],
    // The DevTools pipe is private to this fresh test profile. No TCP port or
    // user browser session is used. This flag enables Extensions.loadUnpacked.
    args: ['--enable-unsafe-extension-debugging', '--disable-sync',
      '--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1', '--no-proxy-server']
  });
  const log = (...args) => console.log('[' + channel + ']', ...args);
  try {
    const browser = context.browser();
    const cdp = await browser.newBrowserCDPSession();
    const errors = [];
    const requests = [];
    const network = { zone: 'America/New_York', mode: 'ok', country: 'US', region: 'NY' };
    log(browser.version());
    context.setDefaultTimeout(15000);
    context.on('weberror', error => errors.push(error.error().message));
    context.on('console', message => {
      if (message.type() === 'error' && message.location().url.startsWith('chrome-extension://')) {
        errors.push(message.text());
      }
    });
    await context.route(/^https:\/\/(ipwho\.is|ipapi\.co)\//, async route => {
      const request = route.request();
      const hostname = new URL(request.url()).hostname;
      requests.push(hostname);
      if (network.mode === 'block' || (network.mode === 'fallback' && hostname === 'ipwho.is')) {
        return route.fulfill({ status: 503, body: 'Unavailable' });
      }
      if (network.mode === 'pending') {
        await delay(2000);
      }
      const ip = hostname === 'ipwho.is' ? '198.51.100.29' : '2001:db8::1234';
      const json = hostname === 'ipwho.is' ? { success: true, timezone: { id: network.zone }, ip }
        : { timezone: network.zone, ip };
      json.country_code = network.country;
      json.region_code = network.region;
      await route.fulfill({ json }).catch(() => {});
    });
    await context.route(/^https?:\/\/[^/]+\.test(?::\d+)?\//, async route => {
      const url = new URL(route.request().url());
      const body = `<!doctype html><meta charset="utf-8"><script nonce="demo">
      window.first = {zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        locale: Intl.DateTimeFormat().resolvedOptions().locale,
        language: navigator.language, languages: [...navigator.languages],
        offset: new Date('2026-01-01T00:00:00Z').getTimezoneOffset()};
      </script><title>Local test</title><p>Fixture</p>${url.searchParams.has('frames') ?
        '<iframe src="https://frames.example.test/framed"></iframe><iframe src="/framed"></iframe>' : ''}`;
      return route.fulfill({
        status: 200, contentType: 'text/html',
        headers: { 'Content-Security-Policy': "script-src 'nonce-demo'; object-src 'none'" }, body
      });
    });
    const web = context.pages()[0] || await context.newPage();
    await web.goto('https://work.example.test/work/today');
    const nativeZone = await web.evaluate(() => window.first.zone);
    const nativeLanguage = await web.evaluate(() => navigator.language);
    const { id } = await cdp.send('Extensions.loadUnpacked', { path: extensionPath });
    const base = 'chrome-extension://' + id;
    const worker = await until(() => context.serviceWorkers().find(w => w.url().startsWith(base)), 'extension worker');
    const read = () => worker.evaluate(() => chrome.storage.local.get(null));
    const temp = () => worker.evaluate(() => chrome.storage.session.get(null));
    const early = () => worker.evaluate(() => chrome.scripting.getRegisteredContentScripts());
    const settled = () => until(async () => {
      const state = await read();
      return state.lastAttempt && !(await temp()).checking && state;
    }, 'first IP lookup', 20000);
    const popup = await context.newPage();
    await web.bringToFront();
    await popup.goto(base + '/popup.html');
    await popup.locator('#enabled:enabled').waitFor({ state: 'attached' });
    await popup.bringToFront();
    const send = async (type, value) => popup.evaluate(([type, value]) =>
      chrome.runtime.sendMessage({ type, value }), [type, value]);
    const shot = async name => {
      await popup.locator('main:visible').screenshot({ path: resolve(output, channel + '-' + name + '.png') });
    };
    await run({ context, cdp, web, popup, worker, base, read, temp, early, settled, nativeZone, nativeLanguage,
      send, shot, errors, network, requests, log });
  } finally {
    await context.close();
  }
}
