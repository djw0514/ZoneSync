// Exercise the actual HTTP header, not just the stored DNR rule or a route
// intercepted by CDP. The server binds only to IPv4 loopback on a random port.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { until, withExtension } from './fixture.mjs';

const server = createServer((req, res) => {
  const language = req.headers['accept-language'] ?? '';
  res.setHeader('Cache-Control', 'no-store');
  if (req.url === '/echo') {
    res.setHeader('Content-Type', 'text/plain');
    res.end(language);
    return;
  }
  if (req.url === '/work?redirect' || req.url === '/goto-work') {
    res.writeHead(302, { Location: req.url === '/goto-work' ? '/work' : '/personal' });
    res.end();
    return;
  }
  if (req.url === '/work?empty') {
    res.writeHead(204);
    res.end();
    return;
  }
  if (req.url === '/work?cancel') {
    server.emit('pending-navigation');
    // Stop a stalled test from leaving a navigation open indefinitely.
    res.setTimeout(5000, () => res.destroy());
    return;
  }
  if (req.url === '/work?download') {
    res.writeHead(200, { 'Content-Disposition': 'attachment; filename="test.txt"' });
    res.end('Local extension test');
    return;
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'nonce-local'");
  res.end(`<!doctype html><meta charset="utf-8">
    <script nonce="local">
      window.header = ${JSON.stringify(language).replace(/</g, '\\u003c')};
      window.events = [];
      window.initialFetch = fetch('/echo', {cache: 'no-store'}).then(r => r.text());
      window.addEventListener("languagechange", () => window.events.push(navigator.language));
      window.first = {
        language: navigator.language, languages: [...navigator.languages],
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        dateLocale: new Intl.DateTimeFormat().resolvedOptions().locale,
        numberLocale: Intl.NumberFormat().resolvedOptions().locale,
        number: (1234567.89).toLocaleString(),
        explicitLanguage: new Intl.NumberFormat('it-IT').resolvedOptions().locale,
        explicitZone: new Intl.DateTimeFormat('it-IT', { timeZone: 'UTC' }).resolvedOptions().timeZone
      };
    </script><p>Local test page</p>${req.url.includes('frames=1') ? '<iframe src="/embedded"></iframe>' : ''}`);
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const base = 'http://127.0.0.1:' + server.address().port;
const choice = process.argv.slice(2);

async function verify(channel) {
  await withExtension(channel, async fixture => {
    const { context, web, popup, worker, settled, send, read, temp, network, nativeLanguage,
      requests, nativeZone, shot, errors, log } = fixture;
    const first = await settled();
    assert.equal(first.headerError, false, 'DNR installed');
    assert.equal(first.policy.locale, 'en-US');
    const current = async (locale, zone, page = web) => {
      await until(async () => page.evaluate(([locale, zone]) =>
        navigator.language === locale && Intl.DateTimeFormat().resolvedOptions().timeZone === zone,
        [locale, zone]), 'language ' + locale + ' and zone ' + zone + ' in ' + page.url(), 5000);
    };
    const change = async (type, value) => {
      const response = await send(type, value);
      assert.equal(response?.ok, true, response?.error);
      assert.equal((await read()).headerError, false);
    };
    const sync = async (country, region, zone, locale, mode = 'ok') => {
      Object.assign(network, { country, region, zone, mode });
      const before = requests.length;
      await change('sync');
      const state = await until(async () => requests.length > before && !(await temp()).checking && read(), 'IP transition');
      assert.equal(state.policy.zone, zone);
      assert.equal(state.policy.locale, locale);
      assert.equal(state.error, null);
      assert.equal(state.earlyError, false);
      assert.equal(state.headerError, false);
      return state;
    };
    const currentHeader = page => page.evaluate(() => fetch('/echo', { cache: 'no-store' }).then(r => r.text()));
    const header = locale => locale + ',' + locale.split('-')[0] + ';q=0.9';
    const visit = async (page, path, expectedHeader, expectedLocale, expectedZone) => {
      await page.goto(base + path);
      const actual = await page.evaluate(() => ({ ...window.first, header: window.header }));
      assert.equal(actual.header, expectedHeader, 'document Accept-Language for ' + path);
      assert.equal(await page.evaluate(() => window.initialFetch), expectedHeader,
        'first inline fetch Accept-Language for ' + path);
      assert.equal(actual.language, expectedLocale, 'navigator.language at document start for ' + path);
      assert.equal(actual.timeZone, expectedZone, 'first default time zone');
      assert.equal(actual.explicitLanguage, 'it-IT');
      assert.equal(actual.explicitZone, 'UTC');
      if (expectedLocale !== nativeLanguage) {
        assert.deepEqual(actual.languages, [expectedLocale, expectedLocale.split('-')[0]]);
        assert.equal(actual.dateLocale, expectedLocale);
        assert.equal(actual.numberLocale, expectedLocale);
        assert.equal(actual.number, (1234567.89).toLocaleString(expectedLocale));
      }
      return actual;
    };
    const switchLanguage = async on => {
      await popup.locator('.language-line').click();
      await until(async () => (await read()).policy.languageEnabled === on, 'language preference');
    };
    const netRules = () => worker.evaluate(async () => ({
      docs: await chrome.declarativeNetRequest.getDynamicRules(),
      resources: await chrome.declarativeNetRequest.getSessionRules()
    }));
    await visit(web, '/home?frames=1', header('en-US'), 'en-US', 'America/New_York');
    assert.equal(await currentHeader(web), header('en-US'));
    assert.equal(await web.frames()[1].evaluate(() => window.header), header('en-US'));
    assert.ok(await web.evaluate(() => Object.isFrozen(navigator.languages) &&
      navigator.languages === navigator.languages && !Object.hasOwn(navigator, 'language')));
    await switchLanguage(false);
    await current(nativeLanguage, 'America/New_York');
    assert.deepEqual(await netRules(), { docs: [], resources: [] });
    const original = await currentHeader(web);
    assert.notEqual(original, header('en-US'));
    await visit(web, '/disabled', original, nativeLanguage, 'America/New_York');
    await switchLanguage(true);
    await current('en-US', 'America/New_York');
    assert.equal(await currentHeader(web), header('en-US'));
    assert.deepEqual(await web.evaluate(() => window.events), ['en-US']);
    log('PASS navigation, fetch and iframe headers, early language, independent switch, native restoration');

    await sync('JP', '13', 'Asia/Tokyo', 'ja-JP');
    await current('ja-JP', 'Asia/Tokyo');
    await until(async () => (await popup.locator('#locale').innerText()) === 'ja-JP', 'popup language');
    await shot('japan');
    await visit(web, '/japan', header('ja-JP'), 'ja-JP', 'Asia/Tokyo');
    await sync('CA', 'ON', 'America/Toronto', 'en-CA');
    await current('en-CA', 'America/Toronto');
    await sync('CA', 'QC', 'America/Toronto', 'fr-CA', 'fallback');
    await current('fr-CA', 'America/Toronto');
    assert.equal(await currentHeader(web), header('fr-CA'));
    assert.deepEqual(await web.evaluate(() => window.events), ['en-CA', 'fr-CA']);
    await visit(web, '/quebec', header('fr-CA'), 'fr-CA', 'America/Toronto');
    await sync('ZZ', '', 'America/Toronto', null);
    await current(nativeLanguage, 'America/Toronto');
    assert.equal(await currentHeader(web), original);
    assert.deepEqual(await netRules(), { docs: [], resources: [] });
    await sync('DE', 'BE', nativeZone, 'de-DE');
    await current('de-DE', nativeZone);
    await visit(web, '/same-time-zone', header('de-DE'), 'de-DE', nativeZone);
    log('PASS IP change, fallback, Québec within the same zone, missing region, native zone with different language');

    const exact = base + '/work';
    await sync('DE', 'BE', 'Europe/Berlin', 'de-DE');
    await change('add', exact);
    await change('scope', 'list');
    await current(nativeLanguage, nativeZone);
    assert.equal(await currentHeader(web), original);
    const other = await context.newPage();
    await visit(other, '/work2', original, nativeLanguage, nativeZone);
    await visit(web, '/work?frames=1#test', header('de-DE'), 'de-DE', 'Europe/Berlin');
    await current('de-DE', 'Europe/Berlin', web.frames()[1]);
    assert.equal(await web.frames()[1].evaluate(() => window.header), header('de-DE'));
    assert.equal(await currentHeader(web), header('de-DE'));
    assert.equal(await currentHeader(web.frames()[1]), header('de-DE'));
    assert.equal(await currentHeader(other), original);
    await web.evaluate(() => history.pushState(null, '', '/personal'));
    await current(nativeLanguage, nativeZone);
    await until(async () => (await currentHeader(web)) === original, 'SPA leaves selected page');
    await web.evaluate(() => history.replaceState(null, '', '/work?a=1'));
    await current('de-DE', 'Europe/Berlin');
    await until(async () => (await currentHeader(web)) === header('de-DE'), 'SPA returns to selected page');
    await visit(web, '/Work', original, nativeLanguage, nativeZone);
    await visit(web, '/work/next', original, nativeLanguage, nativeZone);
    assert.equal(await currentHeader(web), original);
    for (let i = 0; i < 4; ++i) {
      await visit(web, '/work?round=' + i, header('de-DE'), 'de-DE', 'Europe/Berlin');
      await visit(web, '/personal?round=' + i, original, nativeLanguage, nativeZone);
    }
    await visit(web, '/goto-work', header('de-DE'), 'de-DE', 'Europe/Berlin');
    await visit(web, '/work?redirect', original, nativeLanguage, nativeZone);
    assert.equal(web.url(), base + '/personal');
    // These navigations must not transfer the selected path's language to
    // the unrelated document that is still displayed in the same tab.
    const empty = web.waitForResponse(r => r.url() === base + '/work?empty' && r.status() === 204);
    await web.goto(base + '/work?empty').catch(() => {});
    await empty;
    assert.equal(web.url(), base + '/personal');
    assert.equal(await currentHeader(web), original);
    const session = await context.newCDPSession(web);
    const pending = once(server, 'pending-navigation', { signal: AbortSignal.timeout(10000) });
    const navigation = web.goto(base + '/work?cancel').catch(() => {});
    await pending;
    await session.send('Page.stopLoading');
    await navigation;
    await session.detach();
    assert.equal(web.url(), base + '/personal');
    assert.equal(await currentHeader(web), original);
    const download = web.waitForEvent('download');
    await web.goto(base + '/work?download').catch(() => {});
    await (await download).path();
    assert.equal(web.url(), base + '/personal');
    await until(async () => (await currentHeader(web)) === original, 'original language after download');
    log('PASS repeated first fetches across scope boundaries, redirects, no-content, cancellation and download');
    await visit(web, '/work/next', original, nativeLanguage, nativeZone);
    await change('add', base + '/work/*');
    await current('de-DE', 'Europe/Berlin');
    await visit(web, '/work/item', header('de-DE'), 'de-DE', 'Europe/Berlin');
    assert.equal(await currentHeader(other), original);
    await change('remove', base + '/work/*');
    await current(nativeLanguage, nativeZone);
    assert.equal(await currentHeader(web), original);
    await change('remove', exact);
    assert.deepEqual(await netRules(), { docs: [], resources: [] });
    assert.equal((await read()).policy.locale, null);
    assert.equal((await temp()).ip, null);
    await change('scope', 'all');
    await current('de-DE', 'Europe/Berlin');
    await change('enabled', false);
    await current(nativeLanguage, nativeZone);
    assert.equal(await currentHeader(web), original);
    assert.deepEqual(await netRules(), { docs: [], resources: [] });
    assert.deepEqual(errors, []);
    log('PASS exact URL, prefix, mixed tabs, SPA, rule removal, empty list, master pause and rule cleanup');
  });
}

try {
  for (const channel of choice.length ? choice : ['chrome', 'msedge']) {
    try { await verify(channel); } catch (error) {
      console.error('[' + channel + ']', error);
      process.exitCode = 1;
    }
  }
} finally {
  server.close();
  server.closeAllConnections();
}
