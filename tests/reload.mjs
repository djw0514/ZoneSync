import assert from 'node:assert/strict';
import { cp, mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import { extension, output, until, withExtension } from './fixture.mjs';

const choices = process.argv.slice(2);
const upgrade = process.env.TEST_UPGRADE === '1';
for (const channel of choices.length ? choices : ['chrome', 'msedge']) {
  try {
    let testedPath = extension;
    if (upgrade) {
      testedPath = await mkdtemp(join(output, 'upgrade-'));
      await cp(join(output, 'v1.0.0'), testedPath, { recursive: true });
    }
    await withExtension(channel, async ({ context, cdp, web, popup, base, settled, nativeZone, nativeLanguage, send, worker, network, log, errors }) => {
      const zone = (await settled()).policy.zone;
      assert.equal(await worker.evaluate(() => chrome.runtime.getManifest().version), upgrade ? '1.0.0' : '1.1.0');
      const rule = 'https://work.example.test/work/today';
      assert.ok((await send('add', rule)).ok);
      assert.ok((await send('minutes', 30)).ok);
      assert.ok((await send('scope', 'list')).ok);
      await web.goto(rule);
      await until(() => web.evaluate(z => Intl.DateTimeFormat().resolvedOptions().timeZone === z, zone), 'initial zone');
      await popup.close();
      network.mode = 'block';
      if (channel === 'chrome' || channel === 'chromium') {
        // CDP's temporary initial installation is allowed without developer
        // mode. A subsequent unpacked reload needs the normal installation
        // setting in this *disposable* test profile, as described in README.
        const manager = await context.newPage();
        await manager.goto('chrome://extensions/');
        const developerMode = manager.locator('extensions-toolbar #devMode');
        await developerMode.waitFor();
        if (await developerMode.getAttribute('aria-checked') !== 'true') {
          await developerMode.click();
          await until(async () => (await developerMode.getAttribute('aria-checked')) === 'true',
            'developer mode in temporary profile');
        }
        await manager.close();
      }
      if (upgrade) await cp(extension, testedPath, { recursive: true });
      // Identify a fresh global scope, even if the driver reuses its Worker object.
      await worker.evaluate(() => {
        globalThis.beforeExtensionReload = true;
        setTimeout(() => chrome.runtime.reload(), 100);
      });
      await new Promise(resolve => setTimeout(resolve, 1700));
      const ownExtension = async () => {
        const result = await cdp.send('Extensions.getExtensions').catch(() => null);
        return result ? result.extensions.find(extension => base.includes(extension.id))?.enabled : 'n/a';
      };
      log('after reload', { enabled: await ownExtension(), errors,
        workers: context.serviceWorkers().filter(w => w.url().startsWith(base)).length });
      const options = await context.newPage();
      await options.goto(base + '/popup.html');
      const control = (type, value) => options.evaluate(([type, value]) =>
        chrome.runtime.sendMessage({ type, value }), [type, value]);
      assert.ok((await control('sync')).ok);
      const fresh = await until(async () => {
        for (const candidate of context.serviceWorkers().filter(w => w.url().startsWith(base))) {
          const ready = await candidate.evaluate(() => !globalThis.beforeExtensionReload &&
            !!chrome.runtime?.id).catch(() => false);
          if (ready) return candidate;
        }
        return false;
      }, 'extension worker reload', 15000);
      const read = () => fresh.evaluate(() => chrome.storage.local.get(null));
      assert.equal(await fresh.evaluate(() => chrome.runtime.getManifest().version), '1.1.0');
      const state = await read();
      assert.equal(state.policy.scope, 'list');
      assert.deepEqual(state.policy.rules, [rule]);
      assert.equal(state.policy.zone, zone);
      assert.equal(state.policy.locale, upgrade ? null : 'en-US');
      assert.equal(state.policy.languageEnabled, true);
      assert.equal(state.minutes, 30);
      const alarm = await until(() => fresh.evaluate(() => chrome.alarms.get('ip-time-zone-sync')), 'alarm restored');
      assert.equal(alarm.periodInMinutes, 30);
      const next = await context.newPage();
      await next.goto(rule);
      assert.equal(await next.evaluate(() => window.first.zone), zone);
      assert.equal(await next.evaluate(() => window.first.language), upgrade ? nativeLanguage : 'en-US');
      await next.goto('https://other.test');
      assert.equal(await next.evaluate(() => window.first.zone), nativeZone);
      log('PASS stored rules, alarm and cached time zone after offline ' + (upgrade ? 'v1.0.0 upgrade' : 'reload'));
      assert.ok((await control('enabled', false)).ok);
      await until(() => web.evaluate(z => Intl.DateTimeFormat().resolvedOptions().timeZone === z, nativeZone),
        'restore tab open before extension reload', 4000);
      network.mode = 'ok';
      network.zone = 'Asia/Tokyo';
      network.country = 'JP';
      assert.ok((await control('enabled', true)).ok);
      await until(() => web.evaluate(z => Intl.DateTimeFormat().resolvedOptions().timeZone === z &&
        navigator.language === 'ja-JP', 'Asia/Tokyo'),
        'apply to previous document', 4000);
      assert.equal(await next.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone), nativeZone);
      assert.equal(await next.evaluate(() => navigator.language), nativeLanguage);
      assert.deepEqual(errors, []);
      log('PASS pause/resume and existing-tab updates after extension reload');
    }, testedPath);
  } catch (error) {
    console.error('[' + channel + ']', error);
    process.exitCode = 1;
  }
}
