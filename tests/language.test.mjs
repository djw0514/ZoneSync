import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { defaults, rules, updatePolicy, withDefaults } from '../extension/settings.js';
import { locales, localeWidth, activeLocale, inferLocale } from '../extension/locales.js';
import { documentRules, headerValue, navigationRegex, resourceRules, syncLanguageHeaders,
  updateLanguageTab } from '../extension/language-headers.js';
import { lookup } from '../extension/providers.js';

const profile = { ...defaults.policy, zone: 'Europe/Paris', locale: 'fr-FR' };

test('IP country and region codes map to supported browser preferences', () => {
  for (const [country, region, expected] of [
    ['JP', '13', 'ja-JP'], ['US', 'CA', 'en-US'], ['DE', null, 'de-DE'],
    ['gb', null, 'en-GB'], ['UK', null, 'en-GB'], ['FR', 'IDF', 'fr-FR'],
    ['CN', 'GD', 'zh-CN'], ['HK', null, 'zh-HK'], ['TW', null, 'zh-TW'],
    ['SG', null, 'en-SG'], ['KR', null, 'ko-KR'], ['BR', null, 'pt-BR'],
    ['CA', 'QC', 'fr-CA'], ['CA', 'ca-qc', 'fr-CA'], ['CA', 'ON', 'en-CA'],
    ['CH', 'TI', 'it-CH'], ['CH', 'GE', 'fr-CH'], ['CH', 'ZH', 'de-CH'],
    ['BE', 'WAL', 'fr-BE'], ['BE', 'VAN', 'nl-BE'], ['US', 'CA-QC', 'en-US'],
    ['ZZ', null, null], ['', null, null], ['USA', null, null], ['XX', null, null],
    ['US\r\nX-Bad: true', 'CA', null], ['<script>', null, null], [undefined, 'QC', null]
  ]) assert.equal(inferLocale(country, region), expected, country + ' ' + region);
  assert.equal(headerValue('ja-JP'), 'ja-JP,ja;q=0.9');
  for (const tag of locales) {
    assert.match(tag, /^[a-z]{2,3}-[A-Z]{2}$/);
    assert.equal(Intl.getCanonicalLocales(tag)[0], tag);
  }
});

test('missing or invalid country does not invalidate the time zone or cause another lookup', async () => {
  for (const country_code of [undefined, null, 'XX', '<untrusted>']) {
    let requests = 0;
    const result = await lookup(new AbortController().signal, {
      request: async () => {
        requests++;
        return { ok: true, json: async () => ({
          ip: '203.0.113.1', success: true, timezone: { id: 'Asia/Tokyo' }, country_code
        }) };
      }
    });
    assert.equal(result.zone, 'Asia/Tokyo');
    assert.equal(result.locale, null);
    assert.equal(requests, 1);
  }
});

test('v1.0 migration preserves paused state, scope, rules and interval', () => {
  const old = { policy: { enabled: false, rules: ['*://example.com/*'], scope: 'list', zone: null }, minutes: 30 };
  const upgraded = withDefaults(old);
  assert.equal(upgraded.policy.languageEnabled, true);
  assert.equal(upgraded.policy.enabled, false);
  assert.deepEqual(upgraded.policy.rules, old.policy.rules);
  assert.equal(upgraded.policy.scope, old.policy.scope);
  assert.equal(upgraded.minutes, 30);
  assert.equal(upgraded.policy.locale, null);
  const off = updatePolicy(profile, { type: 'language', value: false });
  assert.equal(off.zone, 'Europe/Paris');
  assert.equal(activeLocale(off), null);
  assert.equal(activeLocale(updatePolicy(off, { type: 'language', value: true })), 'fr-FR');
  assert.equal(activeLocale({ ...profile, locale: 'pt-BR\nother: value' }), null);
  assert.throws(() => updatePolicy(profile, { type: 'language', value: 'false' }));
});

test('header URL filters match the exact same pages as the script allowlist', () => {
  const hosts = ['example.com', '*.example.com', 'work.example.com', 'example.com:443',
    'example.com:80', 'example.com:123', '127.0.0.1:80', '[::1]:8080', '例子.测试'];
  const addresses = ['example.com', 'work.example.com', 'www.work.example.com', 'otherexample.com',
    'example.com.evil.test', 'example.com:443', 'example.com:80', 'example.com:123',
    'example.com:1234', '127.0.0.1:80', '[::1]:8080', '例子.测试'];
  const paths = ['/', '/abc', '/work/*', '/a.b+$()', '/中文/*', '/a*'];
  const targets = ['/', '/abc', '/ABC', '/abcd', '/abc?q=1', '/abc#query', '/abc/child', '/work/',
    '/work/today', '/work2/today', '/中文/1', '/a.b+$()', '/aXb+$()', '/a'];
  const urls = ['https', 'http'].flatMap(scheme => addresses.flatMap(host =>
    targets.map(path => new URL(scheme + '://' + host + path).href)));
  for (const host of hosts) {
    for (const scheme of ['https://', '*://', 'http://']) {
      for (const path of paths) {
        const pattern = rules.normalize(scheme + host + path);
        const regex = new RegExp(navigationRegex(pattern));
        for (const url of urls) assert.equal(regex.test(url), !!rules.matchingRule([pattern], url),
          pattern + ' vs ' + url);
      }
    }
  }
});

test('language header actions touch only Accept-Language on eligible documents and tab resources', () => {
  const scoped = { ...profile, scope: 'list', rules: ['https://example.com/path'] };
  assert.equal(documentRules(scoped).length, 1);
  const [nav] = documentRules(scoped);
  assert.deepEqual(nav.action, { type: 'modifyHeaders',
    requestHeaders: [{ header: 'accept-language', operation: 'set', value: 'fr-FR,fr;q=0.9' }] });
  assert.deepEqual(nav.condition.resourceTypes, ['main_frame']);
  assert.equal(nav.condition.isUrlFilterCaseSensitive, true);
  assert.deepEqual(resourceRules(scoped, new Set()), []);
  const [resource] = resourceRules(scoped, new Set([42, 99]));
  assert.deepEqual(resource.condition.tabIds, [42, 99]);
  assert.deepEqual(resource.condition.excludedResourceTypes, ['main_frame']);
  assert.deepEqual(resourceRules(profile, new Set())[0].condition.excludedTabIds, [-1]);
  for (const delta of [{ enabled: false }, { languageEnabled: false }, { zone: null },
    { rules: [] }, { locale: 'bad-locale' }, { locale: null }]) {
    assert.deepEqual(documentRules({ ...scoped, ...delta }), []);
    assert.deepEqual(resourceRules({ ...scoped, ...delta }, new Set([1])), []);
  }
});

test('a rejected header rule clears previous broad rules and can recover on the next sync', async t => {
  const previous = globalThis.chrome;
  t.after(() => {
    if (previous === undefined) delete globalThis.chrome;
    else globalThis.chrome = previous;
  });
  let dynamic = [];
  let session = [];
  let fail = false;
  const replace = (current, { removeRuleIds = [], addRules = [] }) =>
    current.filter(rule => !removeRuleIds.includes(rule.id)).concat(addRules);
  globalThis.chrome = {
    tabs: { query: async () => [{ id: 3, url: 'https://example.com/path' },
      { id: 4, url: 'https://example.com/other' }] },
    declarativeNetRequest: {
      getDynamicRules: async () => dynamic,
      updateDynamicRules: async update => {
        if (fail && update.addRules?.length) throw new Error('rule rejected');
        dynamic = replace(dynamic, update);
      },
      updateSessionRules: async update => { session = replace(session, update); }
    }
  };
  const limited = { ...profile, scope: 'list', rules: ['https://example.com/path'] };
  await syncLanguageHeaders(profile);
  assert.deepEqual(dynamic, documentRules(profile));
  assert.deepEqual(session, resourceRules(profile, new Set()));
  fail = true;
  await assert.rejects(syncLanguageHeaders(limited), /rule rejected/);
  assert.deepEqual(dynamic, []);
  assert.deepEqual(session, []);
  fail = false;
  await syncLanguageHeaders(limited);
  assert.deepEqual(dynamic, documentRules(limited));
  assert.deepEqual(session[0].condition.tabIds, [3]);
  await updateLanguageTab(4, 'https://example.com/path');
  assert.deepEqual(session[0].condition.tabIds, [3, 4]);
  await updateLanguageTab(3, null);
  assert.deepEqual(session[0].condition.tabIds, [4]);
  await syncLanguageHeaders({ ...limited, languageEnabled: false });
  assert.deepEqual(dynamic, []);
  assert.deepEqual(session, []);
});

test('all generated locale selectors deliver one coherent profile before document scripts', async () => {
  const load = async name => new vm.Script(await readFile(new URL('../extension/early/' + name + '.js', import.meta.url), 'utf8'));
  const rows = await Promise.all(Array.from({ length: Math.ceil(locales.length / localeWidth) }, (_, i) => load('locales-' + i)));
  const cols = await Promise.all(Array.from({ length: localeWidth }, (_, i) => load('select-' + i)));
  const [row, pick] = await Promise.all([load('row-0'), load('pick-0')]);
  const events = [];
  const context = vm.createContext({
    window: { dispatchEvent: e => events.push({ ...e.detail }) },
    CustomEvent: class { constructor(type, init) { assert.equal(type, 'ip-time-zone/profile/v2'); this.detail = init.detail; } }
  });
  for (let i = 0; i < locales.length; ++i) {
    rows[Math.floor(i / localeWidth)].runInContext(context);
    cols[i % localeWidth].runInContext(context);
    row.runInContext(context);
    pick.runInContext(context);
    assert.equal(vm.runInContext('globalThis[Symbol.for("ip-time-zone/early-locale/v2")]', context), undefined);
    assert.deepEqual(events[i], { zone: 'Africa/Abidjan', locale: locales[i] });
  }
  assert.equal(events.length, locales.length);
});
