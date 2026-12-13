// Let the actual two-minute alarm elapse. No polling or messages are sent to
// the extension during this interval. The pages and lookup responses are local.
import assert from 'node:assert/strict';
import { withExtension, until } from './fixture.mjs';

async function verify(channel) {
  await withExtension(channel, async ({ web, popup, settled, log, network, requests, send, errors }) => {
    const initial = await settled();
    assert.equal(initial.policy.zone, 'America/New_York');
    const ok = await send('minutes', 2);
    assert.equal(ok.ok, true);
    await web.goto('https://work.example.test/existing?frames=1');
    const count = requests.length;
    const start = Date.now();
    network.zone = 'Asia/Tokyo';
    network.country = 'JP';
    await web.bringToFront();
    await popup.close();
    log('Waiting for the real browser alarm, mock network only');
    await until(() => requests.length > count, '2 minute alarm', 165000);
    const seconds = Math.round((Date.now() - start) / 1000);
    for (const frame of web.frames()) {
      await until(async () => (await frame.evaluate(() =>
        Intl.DateTimeFormat().resolvedOptions().timeZone)) === network.zone &&
        (await frame.evaluate(() => navigator.language)) === 'ja-JP', 'automatic time zone and language change');
    }
    assert.ok(seconds >= 110, 'detected duplicate synchronization');
    assert.equal(requests.length, count + 1);
    await web.reload();
    assert.equal(await web.evaluate(() => window.first.zone), network.zone);
    assert.equal(await web.evaluate(() => window.first.language), 'ja-JP');
    assert.deepEqual(errors, []);
    log('PASS unattended automatic update after ' + seconds + 's, including existing frames and next navigation');
  });
}

const channels = process.argv.slice(2);
const results = await Promise.allSettled((channels.length ? channels : ['chrome', 'msedge']).map(verify));
for (const result of results) {
  if (result.status === 'rejected') {
    console.error(result.reason);
    process.exitCode = 1;
  }
}
