import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../extension/page.js', import.meta.url), 'utf8');
function createPage() {
  const bus = new EventTarget();
  const context = vm.createContext({
    Event, addEventListener: bus.addEventListener.bind(bus), dispatchEvent: bus.dispatchEvent.bind(bus)
  });
  const run = code => vm.runInContext(code, context);
  run('globalThis.window = globalThis; globalThis.Temporal = undefined');
  run('const Orig = Date, origHours = Date.prototype.getHours, origIntl = Intl.DateTimeFormat;');
  const install = () => run(source);
  const change = (zone, locale = null) => bus.dispatchEvent(Object.assign(
    new Event('ip-time-zone/profile/v2'), { detail: { zone, locale } }));
  install();
  return { run, change, install };
}

function inTimezone(timeZone, job) {
  // Only this test process changes its TZ; the machine's settings are untouched.
  const saved = process.env.TZ;
  try {
    process.env.TZ = timeZone;
    return job();
  } finally {
    if (saved === undefined) delete process.env.TZ;
    else process.env.TZ = saved;
  }
}

test('date access, strings, offsets and locale formatting match the native target time zone', () => {
  const sample = `(() => {
    const stamps = [Date.UTC(1901,0,1), -1, 0, Date.UTC(2000,1,29,23,45,59,999),
      Date.UTC(2025,2,9,6,59,59), Date.UTC(2025,2,9,7), Date.UTC(2025,10,2,5,30),
      Date.UTC(2025,10,2,6,30), Date.UTC(2031,6,2,4,30), Date.UTC(2045,0,3)];
    return JSON.stringify(stamps.map(ms => {
      const d = new Date(ms);
      return [d.getTime(), +d, d.toJSON(), d.toISOString(), d.toUTCString(), d.toDateString(),
        d.getTimezoneOffset(), d.getFullYear(), d.getYear(), d.getMonth(), d.getDate(), d.getDay(),
        d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds(),
        d.getUTCHours(), d.getUTCDate(), d.getUTCMonth(), d.getUTCMilliseconds(),
        d.toLocaleDateString('en-GB'), d.toLocaleString('zh-CN'), d.toLocaleTimeString('en-US'),
        new Intl.DateTimeFormat('en-US', {dateStyle:'full',timeStyle:'long'}).format(d),
        d.toTimeString().split(' (')[0], d.toString().split(' (')[0]];
    }));
  })()`;
  for (const zone of ['Asia/Kathmandu', 'America/New_York', 'Asia/Kolkata', 'Australia/Lord_Howe',
    'Pacific/Chatham', 'Africa/Casablanca', 'America/St_Johns', 'Europe/Berlin', 'UTC']) {
    const expected = inTimezone(zone, () => JSON.parse(vm.runInNewContext(sample)));
    const actual = inTimezone('Asia/Shanghai', () => {
      const page = createPage();
      page.change(zone);
      return JSON.parse(page.run(sample));
    });
    assert.deepEqual(actual, expected, zone);
  }
});

test('wall time construction, setters, parsing and compatibility with native DST transitions', () => {
  const sample = `(() => {
    const values = [
      new Date(2026,2,8,2,30), new Date(2026,10,1,1,30), new Date(2026,2,29,2,15),
      new Date(2026,9,4,2,15), new Date(2011,11,30,8), new Date(99,12,0), new Date(1,0),
      new Date(2026,11,31,47,90,-2,-25), new Date(2026,1,undefined),
      new Date({ valueOf: () => 1234 }), new Date({ toString: () => '2026-01-02T12:23:34' }),
      new Date(new Date(73560)), new Date(null), new Date(undefined), new Date(NaN)
    ].map(Number);
    for (const s of ['2026','2026-07','2026-07-01', '2026-07-01T21:09:10.555',
      '2026-07-01T21:09:10Z','2026-03-08T02:30:00','2026-11-01T01:30:00',
      '2026-11-01T01:30:00-05:00', '2026-11-01T01:30:00+0545',
      '2026-01-02 12:30:00', 'Jan 02 2026 12:30:00', '11/10/2026 8:34 PM',
      'Wed, 01 Jul 2026 11:30:00 GMT', 'Tue Dec 01 2026 11:22:33 GMT+0530 (India Standard Time)',
      '2026-01-02 11:30 PST', 'not a date', '2026-02-29', '2026-02-29T10:00:00']) {
      values.push(Date.parse(s), Number(new Date(s)));
    }
    for (const stamp of [0, NaN, Date.UTC(2026,2,7,17,10,9,8), Date.UTC(2026,10,1,4,45),Date.UTC(2026,9,3,16,0)]) {
      for (const [name, ...args] of [
        ['setFullYear', 2025], ['setFullYear', 2026, 2, 8], ['setMonth', 14, -1],
        ['setDate', 8], ['setDate', 32], ['setYear', 22], ['setYear', 2026],
        ['setHours', 2, 30], ['setMinutes', 61], ['setSeconds', -1, 1423],
        ['setMilliseconds', 1024], ['setTime', 98765], ['setUTCDate', 3], ['setHours', undefined]
      ]) {
        const d = new Date(stamp);
        values.push(d[name](...args), +d);
      }
    }
    return JSON.stringify(values);
  })()`;
  for (const zone of ['America/New_York', 'Australia/Lord_Howe', 'Europe/Berlin', 'Pacific/Apia', 'Asia/Kathmandu']) {
    const expected = inTimezone(zone, () => JSON.parse(vm.runInNewContext(sample)));
    const actual = inTimezone('America/Los_Angeles', () => {
      const page = createPage();
      page.change(zone);
      return JSON.parse(page.run(sample));
    });
    for (const [i, value] of actual.entries()) assert.equal(value, expected[i], zone + ' case ' + i);
  }
});

test('prototype, Intl options, Date subclasses, invalid dates and explicit overrides', () => {
  const { run, change } = createPage();
  change('America/New_York');
  assert.equal(run('new Date() instanceof Date && new Date().constructor === Date'), true);
  assert.equal(run('class EventDate extends Date {}; const e = new EventDate(2026,0,1); e instanceof EventDate && e.toISOString()'), '2026-01-01T05:00:00.000Z');
  assert.equal(run('class Custom extends Intl.DateTimeFormat {}; new Custom() instanceof Custom'), true);
  assert.equal(run('Intl.DateTimeFormat().constructor === Intl.DateTimeFormat'), true);
  assert.equal(run('new Intl.DateTimeFormat("en", Object.create({timeZone:"UTC"})).resolvedOptions().timeZone'), 'UTC');
  assert.equal(run('new Intl.DateTimeFormat("en", Object.freeze({ timeZone: undefined })).resolvedOptions().timeZone'), 'America/New_York');
  assert.equal(run('new Date(0).toLocaleString("en-GB", {timeZone: "UTC"})'), '01/01/1970, 00:00:00');
  assert.equal(run('new Date("bad").toString()'), 'Invalid Date');
  assert.ok(Number.isNaN(run('new Date(NaN).getTimezoneOffset()')));
  assert.throws(() => run('new Date(1n)'), { name: 'TypeError' });
  assert.throws(() => run('Date.parse(Symbol())'), { name: 'TypeError' });
  assert.throws(() => run('new Intl.DateTimeFormat("en", null)'), { name: 'TypeError' });
  assert.throws(() => run('Date.prototype.getHours.call({})'), { name: 'TypeError' });
  assert.throws(() => run('new Intl.DateTimeFormat("en", {timeZone:"Invalid"})'), { name: 'RangeError' });
  assert.equal(run('Date.parse(new Date(0).toString())'), 0);
});

test('repeated injection, zone change, invalid input, live restore, and later reactivation', () => {
  inTimezone('Asia/Shanghai', () => {
    const { run, change, install } = createPage();
    const unchanged = 'Orig === Date && Date.prototype.getHours === origHours && Intl.DateTimeFormat === origIntl';
    assert.equal(run(unchanged), true);
    change('Asia/Shanghai');
    assert.equal(run(unchanged), true);
    change('Europe/London');
    run('const cached = new Date(0), oldCtor = Date, oldGetter = Date.prototype.getHours');
    assert.equal(run('cached.getHours()'), 1);
    install();
    change('Asia/Tokyo');
    assert.equal(run('cached.getHours()'), 9);
    change('Bad/Zone');
    assert.equal(run('cached.getHours()'), 9);
    change(null);
    assert.equal(run(unchanged), true);
    assert.equal(run('oldGetter.call(new oldCtor(0))'), 8);
    change('Asia/Kolkata');
    assert.equal(run('cached.getMinutes()'), 30);
    run('const siteMethod = () => 42; Date.prototype.getHours = siteMethod');
    change(null);
    assert.equal(run('Date.prototype.getHours === siteMethod'), true);
  });
});

test('default language changes formatting, keeps explicit arguments, and fully restores on pause', () => {
  const { run, change } = createPage();
  run(`
    class Navigator {
      get language() { return 'zh-CN'; }
      get languages() { return Object.freeze(['zh-CN', 'zh']); }
    }
    globalThis.Navigator = Navigator;
    globalThis.navigator = new Navigator();
    const originalLanguage = Object.getOwnPropertyDescriptor(Navigator.prototype, 'language').get;
    const nativeNumber = Intl.NumberFormat;
    const numberString = Number.prototype.toLocaleString;
    const nativeCollator = Intl.Collator;
    const date = new Date('2026-02-01T22:02:03Z');
    const changes = [];
    addEventListener('languagechange', () => changes.push(navigator.language));
  `);
  change('Europe/Berlin', 'de-DE');
  assert.equal(run('navigator.language'), 'de-DE');
  assert.equal(run('navigator.languages.join(",")'), 'de-DE,de');
  assert.equal(run('navigator.languages === navigator.languages && Object.isFrozen(navigator.languages)'), true);
  assert.equal(run('new Intl.DateTimeFormat().resolvedOptions().locale'), 'de-DE');
  assert.equal(run('date.toLocaleString() === date.toLocaleString("de-DE",{timeZone:"Europe/Berlin"})'), true);
  assert.equal(run('new Intl.DateTimeFormat("ja-JP").resolvedOptions().locale'), 'ja-JP');
  assert.equal(run('new Intl.DateTimeFormat(undefined,{timeZone:"UTC"}).resolvedOptions().timeZone'), 'UTC');
  assert.equal(run('new Intl.DateTimeFormat([]).resolvedOptions().locale'), 'de-DE');
  assert.equal(run('new Intl.NumberFormat().constructor === Intl.NumberFormat'), true);
  assert.equal(run('new Intl.NumberFormat("en-US").format(1000.5)'), '1,000.5');
  assert.equal(run('(1000.5).toLocaleString()'), '1.000,5');
  assert.equal(run('(1000n).toLocaleString()'), '1.000');
  assert.equal(run('new Intl.PluralRules().resolvedOptions().locale'), 'de');
  assert.equal(run('new Intl.Collator().resolvedOptions().locale'), 'de');
  assert.throws(() => run('new Intl.NumberFormat(null)'), { name: 'TypeError' });
  assert.throws(() => run('new Intl.DateTimeFormat("not_a_tag")'), { name: 'RangeError' });
  change('Europe/Istanbul', 'tr-TR');
  change('Europe/Istanbul', 'tr-TR');
  assert.equal(run('"i".toLocaleUpperCase()'), 'İ');
  assert.equal(run('"i".toLocaleUpperCase("en-US")'), 'I');
  change('Europe/Istanbul', null);
  assert.equal(run('new Intl.DateTimeFormat().resolvedOptions().timeZone'), 'Europe/Istanbul');
  assert.equal(run('navigator.language'), 'zh-CN');
  assert.equal(run('changes.join(",")'), 'de-DE,tr-TR,zh-CN');
  assert.equal(run('Intl.NumberFormat === nativeNumber && Intl.Collator === nativeCollator'), true);
  assert.equal(run('Number.prototype.toLocaleString === numberString'), true);
  assert.equal(run("Object.getOwnPropertyDescriptor(Navigator.prototype, 'language').get === originalLanguage"), true);
  change('Asia/Tokyo', 'ja-JP');
  change(null);
  assert.equal(run('navigator.language'), 'zh-CN');
  assert.equal(run('Intl.DateTimeFormat === origIntl && Date === Orig'), true);
});
