// Full end-to-end test with real temporary browser profiles. All HTTP(S)
// content is intercepted locally and DNS is disabled in the test profile.
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { until, withExtension } from './fixture.mjs';

const choices = process.argv.slice(2);
for (const channel of choices.length ? choices : ['chrome', 'msedge']) {
  try {
    await withExtension(channel, async fixture => {
      const { web, popup, worker, read, temp, early, settled, nativeZone, shot, log,
        send, errors, network, requests } = fixture;
      const target = 'America/New_York';
      const current = frame => frame.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
      const ensure = async (expected, frame = web) => {
        try {
          await until(async () => (await current(frame)) === expected, 'zone ' + expected, 4000);
        } catch (error) {
          throw new Error(error.message + ' on ' + frame.url() + ', got ' + await current(frame));
        }
      };
      const navigate = async (url, expected) => {
        await web.goto(url);
        assert.equal(await web.evaluate(() => window.first.zone), expected, 'first script on ' + url);
        await ensure(expected);
      };
      const click = name => popup.locator(name).click();
      const changed = async check => until(async () => check(await read()), 'storage change');
      const alarms = async () => worker.evaluate(() => chrome.alarms.getAll());
      const reloadZone = async (mode, zone, error = null) => {
        network.mode = mode;
        network.zone = zone;
        network.country = ({
          'Australia/Adelaide': 'AU', 'Asia/Tokyo': 'JP', 'Pacific/Chatham': 'NZ'
        })[zone] ?? 'US';
        network.region = '';
        const count = requests.length;
        const before = (await read()).lastAttempt;
        await click('#sync');
        await until(async () => requests.length > count && !(await temp()).checking &&
          (await read()).lastAttempt > before, 'manual sync');
        assert.equal((await read()).error, error);
      };
      const add = async value => {
        await popup.locator('#rule').fill(value);
        await click('#rule-form button');
      };
      const command = async (type, value) => {
        const response = await send(type, value);
        assert.equal(response.ok, true, response.error);
      };
      const check = await settled();
      assert.equal(check.policy.zone, target);
      assert.equal(check.earlyError, false);
      assert.equal(check.headerError, false);
      assert.equal(check.policy.locale, 'en-US');
      assert.equal((await alarms())[0].periodInMinutes, 5);
      assert.equal((await early())[0].allFrames, true);
      assert.deepEqual(requests, ['ipwho.is']);
      assert.equal(Object.hasOwn(check, 'ip'), false);
      await ensure(target);
      assert.equal(await popup.locator('#host').innerText(), 'work.example.test');
      await shot('main');
      assert.match(await popup.locator('#ip').innerText(), /•/);
      await click('#reveal');
      assert.equal(await popup.locator('#ip').innerText(), '198.51.100.29');
      await click('#reveal');
      await click('#help');
      await shot('about');
      await click('#about .back');
      const page = 'https://work.example.test/work/today';
      await navigate(page + '?frames=1', target);
      assert.equal(web.frames().length, 3);
      for (const frame of web.frames()) {
        assert.equal(await frame.evaluate(() => window.first.zone), target, 'main and frames at document_start');
        await ensure(target, frame);
      }
      const sample = await web.evaluate(() => {
        const winter = new Date('2026-01-15T12:34:56.789Z');
        const summer = new Date('2026-07-15T12:34:56.789Z');
        const assigned = new Date(2026, 2, 7, 12);
        assigned.setDate(assigned.getDate() + 1);
        return {
          winter: [winter.getTimezoneOffset(), winter.getHours(), winter.getUTCHours(), winter.getMilliseconds()],
          summer: [summer.getTimezoneOffset(), summer.getHours()],
          text: winter.toString(), now: Date(), time: winter.toTimeString(),
          fraction: winter.toISOString(), json: winter.toJSON(),
          gap: new Date(2026, 2, 8, 2, 30).toISOString(),
          overlap: new Date('2026-11-01T01:30').toISOString(),
          explicit: new Date('2026-11-01T01:30-05:00').toISOString(),
          parsed: Date.parse('2026-01-15T07:34:56.789') === winter.valueOf(),
          dateOnly: Date.parse('2026-01-15') === Date.UTC(2026, 0, 15),
          local: winter.toLocaleTimeString('en-GB', { hourCycle: 'h23' }),
          utc: winter.toLocaleTimeString('en-GB', { hourCycle: 'h23', timeZone: 'UTC' }),
          dateShift: assigned.toISOString(),
          explicitIntl: new Intl.DateTimeFormat('en-US', Object.freeze({ timeZone: 'Asia/Tokyo' })).resolvedOptions().timeZone,
          selectedZone: Intl.DateTimeFormat('en-GB').resolvedOptions().timeZone,
          temporal: globalThis.Temporal && [Temporal.Now.timeZoneId(), Temporal.Now.zonedDateTimeISO().timeZoneId,
            Temporal.Now.zonedDateTimeISO('UTC').timeZoneId],
          realInstant: Math.abs(Date.now() - performance.timeOrigin - performance.now()) < 2000
        };
      });
      assert.deepEqual(sample.winter, [300, 7, 12, 789]);
      assert.deepEqual(sample.summer, [240, 8]);
      assert.match(sample.text, /^Thu Jan 15 2026 07:34:56 GMT-0500 /);
      assert.match(sample.now, / GMT-[04]?[45]00 /);
      assert.match(sample.time, /^07:34:56 GMT-0500/);
      assert.equal(sample.fraction, '2026-01-15T12:34:56.789Z');
      assert.equal(sample.json, sample.fraction);
      assert.equal(sample.gap, '2026-03-08T07:30:00.000Z');
      assert.equal(sample.overlap, '2026-11-01T05:30:00.000Z');
      assert.equal(sample.explicit, '2026-11-01T06:30:00.000Z');
      assert.equal(sample.dateShift, '2026-03-08T16:00:00.000Z');
      assert.ok(sample.parsed && sample.dateOnly && sample.realInstant);
      assert.equal(sample.local, '07:34:56');
      assert.equal(sample.utc, '12:34:56');
      assert.equal(sample.selectedZone, target);
      assert.equal(sample.explicitIntl, 'Asia/Tokyo');
      if (sample.temporal) assert.deepEqual(sample.temporal, [target, target, 'UTC']);
      log('PASS existing tabs, restrictive CSP, first script, frames, Date/Intl, DST, Temporal=' + !!sample.temporal);

      await click('#manage');
      await shot('sites');
      await click('#add-page');
      await changed(s => s.policy.rules.length === 1);
      await click('#use-list');
      await changed(s => s.policy.scope === 'list');
      assert.equal((await read()).earlyError, false);
      assert.equal((await early())[0].allFrames, false);
      await add('https://*/*');
      await popup.waitForSelector('#feedback.error');
      assert.equal((await read()).policy.rules.length, 1);
      await add(page + '?private=ignored#test');
      await until(async () => (await popup.locator('#feedback').innerText()).includes('已在清单中'), 'duplicate message');
      assert.deepEqual((await read()).policy.rules, [page]);
      await navigate(page, target);
      await navigate(page + '?frames=1#view', target);
      for (const frame of web.frames()) await ensure(target, frame);
      await web.evaluate(() => history.pushState(null, '', '/public'));
      for (const frame of web.frames()) await ensure(nativeZone, frame);
      await web.evaluate(() => history.replaceState(null, '', '/work/today'));
      for (const frame of web.frames()) await ensure(target, frame);
      await navigate(page + '2', nativeZone);
      await navigate(page + '/child', nativeZone);
      await navigate('https://work.example.test/work/Today', nativeZone);
      await navigate('http://work.example.test/work/today', nativeZone);
      await navigate('https://outside.test/work/today', nativeZone);
      await navigate(page, target);
      log('PASS exact URL, query, fragment, path boundary, protocol, SPA and iframe changes');

      await click('#rule-list button');
      await changed(s => !s.policy.rules.length);
      await ensure(nativeZone);
      assert.equal((await alarms()).length, 0);
      assert.equal((await early()).length, 0);
      assert.equal((await temp()).ip, null);
      await click('#sites .back');
      await click('#quick-add');
      await changed(s => s.policy.zone === target && s.policy.rules[0] === '*://work.example.test/*');
      await ensure(target);
      await navigate('https://work.example.test/other', target);
      await navigate('https://sub.work.example.test/other', nativeZone);
      await click('#manage');
      await add('*.example.test/team/*');
      await changed(s => s.policy.rules.length === 2);
      await add('http://other.test:8123/*');
      await changed(s => s.policy.rules.length === 3);
      assert.equal((await read()).earlyError, false);
      await shot('list');
      await navigate('https://a.b.example.test/team/index?key=demo', target);
      await navigate('https://example.test/team/index', target);
      await navigate('https://example.test/teams/index', nativeZone);
      await navigate('https://otherexample.test/team/index', nativeZone);
      await navigate('http://other.test:8123/a', target);
      await navigate('http://other.test:8124/a', nativeZone);
      await navigate('https://outside.test/not-listed?frames=1', nativeZone);
      for (const frame of web.frames()) await ensure(nativeZone, frame);
      await click('#sites .back');
      await popup.emulateMedia({ colorScheme: 'dark' });
      await shot('dark');
      await popup.emulateMedia({ colorScheme: 'light' });
      await popup.locator('#minutes').selectOption('15');
      await until(async () => (await alarms())[0]?.periodInMinutes === 15, 'alarm rescheduled');
      await click('.segments label:first-child');
      await changed(s => s.policy.scope === 'all');
      for (const frame of web.frames()) await ensure(target, frame);
      log('PASS empty list, quick add, wildcard, prefix, port, out-of-scope frames, interval and switching modes');

      await reloadZone('fallback', 'Australia/Adelaide');
      assert.deepEqual(requests.slice(-2), ['ipwho.is', 'ipapi.co']);
      assert.equal((await read()).provider, 'ipapi.co');
      assert.equal((await read()).policy.locale, 'en-AU');
      for (const frame of web.frames()) await ensure('Australia/Adelaide', frame);
      assert.equal(await web.evaluate(() => new Date('2026-01-15T00:00Z').getTimezoneOffset()), -630);
      await click('#reveal');
      assert.equal(await popup.locator('#ip').innerText(), '2001:db8::1234');
      await click('#reveal');
      const success = (await read()).lastSuccess;
      await reloadZone('block', 'Asia/Tokyo', 'network');
      await ensure('Australia/Adelaide');
      assert.equal((await read()).lastSuccess, success);
      assert.equal((await read()).policy.locale, 'en-AU');
      assert.ok(await popup.locator('#notice').isVisible());
      await shot('stale');
      await reloadZone('ok', 'Asia/Tokyo');
      await ensure('Asia/Tokyo');
      assert.equal(await web.evaluate(() => navigator.language), 'ja-JP');
      await navigate('https://outside.test/now', 'Asia/Tokyo');
      network.mode = 'pending';
      const count = requests.length;
      await click('#sync');
      await until(async () => (await temp()).checking && requests.length > count, 'pending network');
      await command('sync');
      await click('.switch');
      await changed(s => !s.policy.enabled);
      await ensure(nativeZone);
      await delay(2100);
      assert.equal(requests.length, count + 1);
      assert.equal((await read()).policy.zone, null);
      assert.equal((await temp()).ip, null);
      assert.equal((await early()).length, 0);
      assert.equal((await alarms()).length, 0);
      await shot('paused');
      await navigate('https://work.example.test/paused', nativeZone);
      network.mode = 'block';
      await click('.switch');
      await changed(s => s.policy.enabled && s.error === 'network');
      await ensure(nativeZone);
      await shot('offline');
      await reloadZone('ok', 'Pacific/Chatham');
      await ensure('Pacific/Chatham');
      assert.equal(await web.evaluate(() => new Date('2026-07-01').getTimezoneOffset()), -765);
      assert.equal((await read()).policy.rules.length, 3);
      assert.equal((await alarms())[0].periodInMinutes, 15);
      assert.ok(!errors.length, errors.join('\n'));
      log('PASS fallback, offline cache, cancellation, deduplication, pause, recovery and fractional offsets');
    });
  } catch (error) {
    console.error('[' + channel + ']', error);
    process.exitCode = 1;
  }
}
