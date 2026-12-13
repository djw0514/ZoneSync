import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { defaults, rules, updatePolicy } from '../extension/settings.js';
import { zones, width } from '../extension/early/catalog.js';

test('site and page shortcuts discard credentials, search and fragment', () => {
  const url = 'https://user:pass@Example.com:8787/order/42?token=secret#feedback';
  assert.equal(rules.forTab(url), '*://example.com:8787/*');
  assert.equal(rules.forTab(url, true), 'https://example.com:8787/order/42');
  assert.throws(() => rules.forTab('https://example.com/files/*', true));
  assert.equal(rules.forTab('https://example.com/files/*'), '*://example.com/*');
  assert.equal(rules.normalize('  https://EXAMPLE.com/order/42?auth=test#tab '), 'https://example.com/order/42');
  assert.equal(rules.normalize('例子.测试/工作/*'), '*://xn--fsqu00a.xn--0zwm56d/%E5%B7%A5%E4%BD%9C/*');
  assert.equal(rules.normalize('example.com/'), '*://example.com/');
  assert.equal(rules.display('*://example.com/'), 'example.com/');
  assert.equal(rules.display('*://*.example.com/*'), '*.example.com');
  assert.equal(rules.display('*://*.example.com/work/*'), '*.example.com/work/*');
});

test('domain boundary, wildcard, protocol, path, and port are evaluated independently', () => {
  const example = (input, url) => !!rules.matchingRule([rules.normalize(input)], url);
  assert.equal(example('example.com', 'https://example.com:4321/A'), true);
  assert.equal(example('example.com', 'https://www.example.com'), false);
  assert.equal(example('*.example.com', 'http://example.com'), true);
  assert.equal(example('*.example.com', 'https://dev.eu.example.com/a'), true);
  assert.equal(example('*.example.com', 'https://notexample.com'), false);
  assert.equal(example('*.example.com', 'https://example.com.other.org'), false);
  assert.equal(example('*.example.com', 'https://example.com@evil.org'), false);
  assert.equal(example('example.com:443', 'https://example.com/'), true);
  assert.equal(example('http://localhost:8888', 'http://localhost:8889/'), false);
  assert.equal(example('[::1]:8080', 'http://[::1]:8080/ok'), true);
  assert.equal(example('https://example.com/path', 'https://example.com/path?x=1#abc'), true);
  assert.equal(example('https://example.com/path', 'https://example.com/path/sub'), false);
  assert.equal(example('https://example.com/path', 'https://example.com/Path'), false);
  assert.equal(example('https://example.com/path', 'http://example.com/path'), false);
  assert.equal(example('example.com/team/*', 'http://example.com/team/abc?x=1'), true);
  assert.equal(example('example.com/team/*', 'http://example.com/teams/abc'), false);
  assert.equal(example('example.com/team/*', 'https://example.com/team/../help'), false);
  assert.equal(example('example.com', 'chrome://extensions'), false);
  assert.equal(example('example.com', 'data:text/html,example.com'), false);
  assert.equal(example('example.com', undefined), false);
});

test('bad patterns never silently turn into unrestricted matches', () => {
  for (const input of ['', '*', '<all_urls>', 'https://*/*', 'https://', 'https:///x',
    '*.127.0.0.1', 'bad host', 'host..test', '.host', 'example.com/a*b', 'a.*.com',
    'a@b.com', 'javascript:alert(1)', 'file:///x', 'https://*.bad_domain:.', 'x:65536',
    'https://example.com:1e5', 'bad%2Fhost', 'https://bad\\\\host', 'chrome://settings', 'https://x/**']) {
    assert.throws(() => rules.normalize(input), input);
  }
});

test('empty list, scope changes, de-duplication and pause work without losing the list', () => {
  let policy = { ...defaults.policy, zone: 'Europe/Paris' };
  const change = (type, value) => { policy = updatePolicy(policy, { type, value }); };
  assert.equal(rules.zoneFor(policy, 'https://elsewhere.test'), 'Europe/Paris');
  change('scope', 'list');
  assert.equal(rules.active(policy), false);
  assert.equal(rules.zoneFor(policy, 'https://elsewhere.test'), null);
  change('add', '*.example.com');
  assert.equal(rules.active(policy), true);
  assert.throws(() => change('add', '*://*.EXAMPLE.com/*'));
  assert.equal(rules.zoneFor(policy, 'https://app.example.com/today'), 'Europe/Paris');
  assert.equal(rules.zoneFor(policy, 'https://example.net/'), null);
  change('add', 'https://app.example.net/one');
  assert.deepEqual(rules.earlyPatterns(policy), [
    '*://*.example.com/*', 'https://app.example.net/one', 'https://app.example.net/one?*'
  ]);
  change('enabled', false);
  assert.equal(rules.active(policy), false);
  assert.equal(rules.zoneFor(policy, 'https://app.example.com/today'), null);
  assert.equal(policy.rules.length, 2);
  change('remove', '*://*.example.com/*');
  change('enabled', true);
  assert.equal(policy.zone, null);
  assert.deepEqual(policy.rules, ['https://app.example.net/one']);
  assert.deepEqual(defaults.policy.rules, []);
  assert.throws(() => change('scope', 'anything'));
  assert.throws(() => change('enabled', 1));
});

test('all packaged early scripts deliver exactly one expected name and remove temporary data', async () => {
  const load = async name => new vm.Script(await readFile(new URL('../extension/early/' + name + '.js', import.meta.url), 'utf8'));
  const rows = await Promise.all(Array.from({ length: Math.ceil(zones.length / width) }, (_, i) => load('row-' + i)));
  const picks = await Promise.all(Array.from({ length: width }, (_, i) => load('pick-' + i)));
  const deliveries = [];
  const context = vm.createContext({
    window: { dispatchEvent: event => {
      assert.equal(event.detail.locale, null);
      deliveries.push(event.detail.zone);
    } },
    CustomEvent: class { constructor(type, { detail }) { assert.equal(type, 'ip-time-zone/profile/v2'); this.detail = detail; } }
  });
  for (let i = 0; i < zones.length; i++) {
    rows[Math.floor(i / width)].runInContext(context);
    picks[i % width].runInContext(context);
    assert.equal(vm.runInContext('globalThis[Symbol.for("ip-time-zone/early-row/v1")]', context), undefined);
  }
  assert.deepEqual(deliveries, zones);
  for (const zone of Intl.supportedValuesOf('timeZone')) assert.ok(zones.includes(zone), zone);
});
