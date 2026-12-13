import test from 'node:test';
import assert from 'node:assert/strict';
import { lookup, validAddress, validZone } from '../extension/providers.js';

const signal = () => new AbortController().signal;
const json = data => ({ ok: true, json: async () => data });

test('only valid IP literals and supported IANA time zones enter storage', () => {
  for (const ip of ['198.51.100.8', '2001:db8::abcd', '::ffff:192.0.2.2']) assert.equal(validAddress(ip), true);
  for (const ip of [undefined, 1234, 'host.test', '1.2.3', '1.2.3.2555', '1.02.3.4', 'aaaa:::bb', '::/0', '::!']) {
    assert.equal(validAddress(ip), false);
  }
  for (const zone of ['UTC', 'Asia/Tokyo', 'Pacific/Chatham', 'Etc/GMT-8', 'America/Argentina/Buenos_Aires']) {
    assert.equal(validZone(zone), true);
  }
  for (const zone of [null, 99, '+01:00', 'invalid', 'Asia/Bad', '../Asia/Shanghai', '2026', 'UTC<script>']) {
    assert.equal(validZone(zone), false);
  }
});

test('primary success uses the same geographic lookup for language and time zone', async () => {
  const seen = [];
  const result = await lookup(signal(), { request: async (url, init) => {
    seen.push({ url, init });
    return json({ success: true, ip: '203.0.113.8', city: 'Ignored', country_code: 'IN',
      region_code: 'DL', timezone: { id: 'Asia/Kolkata' } });
  } });
  assert.deepEqual(result, { ip: '203.0.113.8', zone: 'Asia/Kolkata', locale: 'hi-IN', provider: 'ipwho.is' });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, 'https://ipwho.is/?fields=success,ip,timezone.id,country_code,region_code');
  const { init } = seen[0];
  assert.equal(init.credentials, 'omit');
  assert.equal(init.cache, 'no-store');
  assert.equal(init.redirect, 'error');
  assert.equal(init.referrerPolicy, 'no-referrer');
});

test('bad status, malformed data, missing IP and invalid zones all use a separate HTTPS fallback', async () => {
  for (const failed of [
    () => ({ ok: false, status: 429 }), () => { throw new TypeError('Network error'); },
    () => json({ ip: '192.0.2.2', success: false, timezone: { id: 'UTC' } }),
    () => json(null), () => json({ success: true, timezone: { id: 'UTC' } }),
    () => json({ ip: '192.0.2.2', success: true, timezone: { id: 'not valid' } }),
    () => ({ ok: true, json: () => { throw new SyntaxError('bad JSON'); } })
  ]) {
    const request = async url => url === 'https://ipapi.co/json/' ?
      json({ ip: '2001:db8::1', timezone: 'Pacific/Auckland', country_code: 'NZ' }) : failed();
    assert.deepEqual(await lookup(signal(), { request }), {
      ip: '2001:db8::1', zone: 'Pacific/Auckland', locale: 'en-NZ', provider: 'ipapi.co'
    });
  }
});

test('unavailable results are classified without leaking error text to the UI', async () => {
  for (const [reason, request] of [
    ['limit', () => ({ ok: false, status: 429 })],
    ['invalid', () => json({ error: true, reason: 'untrusted' })],
    ['network', () => { throw new Error('sensitive data'); }]
  ]) {
    assert.deepEqual(await lookup(signal(), { request }), { error: reason });
  }
});

test('timeout falls back, while explicit cancellation stops both requests', async () => {
  const hang = (_, { signal }) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
  let calls = 0;
  const request = (url, options) => ++calls === 1 ? hang(url, options) :
    json({ ip: '203.0.113.11', timezone: 'America/New_York' });
  const result = await lookup(signal(), { request, timeout: 15 });
  assert.equal(result.provider, 'ipapi.co');
  calls = 0;
  const controller = new AbortController();
  const pending = lookup(controller.signal, { request });
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(calls, 1);
});
