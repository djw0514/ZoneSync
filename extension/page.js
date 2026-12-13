// The extension supplies an IANA time zone and an optional BCP 47 locale.
// No access here to chrome.storage, the user's IP, or the website list.
(() => {
  'use strict';
  const present = 'ip-time-zone/present/v2';
  if (!window.dispatchEvent(new Event(present, { cancelable: true }))) return;
  window.addEventListener(present, event => event.preventDefault());
  // Undo the v1.0.0 wrappers on open tabs before capturing native methods.
  if (!window.dispatchEvent(new Event('ip-time-zone/present/v1', { cancelable: true }))) {
    window.dispatchEvent(new CustomEvent('ip-time-zone/change/v1', { detail: null }));
  }

  const D = Date;
  const proto = D.prototype;
  const F = Intl.DateTimeFormat;
  const nativeParse = D.parse;
  const nativeUTC = D.UTC;
  const getTime = proto.getTime;
  const setTime = proto.setTime;
  const localOffset = proto.getTimezoneOffset;
  const TemporalAPI = globalThis.Temporal;
  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const pad = (n, digits = 2) => String(n).padStart(digits, '0');
  const replacements = [];
  const languageReplacements = [];
  let zone = null;
  let locale = null;
  let languages = null;
  let offsets, names;
  let lastInstant = NaN;
  let lastOffset;
  let lastWall;

  // All instants, UTC methods and epoch arithmetic stay native. Only operations
  // that use the default local time convert between instants and wall time.
  function offsetAt(ms) {
    if (!Number.isFinite(ms)) return NaN;
    if (lastInstant === ms) return lastOffset;
    let offset;
    if (TemporalAPI?.Instant) {
      offset = TemporalAPI.Instant.fromEpochMilliseconds(ms)
        .toZonedDateTimeISO(zone).offsetNanoseconds / 1000000;
    } else {
      const label = offsets.formatToParts(ms).find(part => part.type === 'timeZoneName').value;
      const parts = /^GMT([+-])(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(label);
      offset = parts ? (parts[1] === '-' ? -1 : 1) *
        (+parts[2] * 3600 + +parts[3] * 60 + +(parts[4] || 0)) * 1000 : 0;
    }
    lastInstant = ms;
    lastOffset = offset;
    lastWall = undefined;
    return offset;
  }

  function wallDate(ms) {
    if (!Number.isFinite(ms)) return new D(NaN);
    const delta = offsetAt(ms);
    return lastWall ??= new D(ms + delta);
  }

  // Compatible disambiguation: choose the earlier instant in an overlap.
  // For a nonexistent time, advance it by the size of the transition.
  function fromWall(wall) {
    if (!Number.isFinite(wall)) return NaN;
    if (TemporalAPI?.ZonedDateTime) {
      const d = new D(wall);
      try {
        return TemporalAPI.ZonedDateTime.from({
          timeZone: zone, year: d.getUTCFullYear(), month: d.getUTCMonth() + 1,
          day: d.getUTCDate(), hour: d.getUTCHours(), minute: d.getUTCMinutes(),
          second: d.getUTCSeconds(), millisecond: d.getUTCMilliseconds()
        }, { disambiguation: 'compatible' }).epochMilliseconds;
      } catch (error) {
        if (error instanceof RangeError) return NaN;
        throw error;
      }
    }
    const limit = 8640000000000000;
    const radius = 36 * 3600000;
    const before = offsetAt(Math.max(-limit, wall - radius));
    const after = offsetAt(Math.min(limit, wall + radius));
    const first = wall - before;
    const second = wall - after;
    if (before !== after && Math.abs(first) <= limit && Math.abs(second) <= limit &&
        offsetAt(first) !== before && offsetAt(second) === after) return second;
    return Math.abs(first) <= limit ? first : NaN;
  }

  function parseLocal(input) {
    const text = `${input}`;
    const instant = nativeParse(text);
    if (!Number.isFinite(instant)) return instant;
    const plain = text.trim().replace(/\s*\([^()]*\)\s*$/, '').trimEnd();
    // ECMAScript date-only ISO forms are UTC. Respect explicit zone suffixes,
    // including offsets, RFC 2822 abbreviations and Date#toString round-trips.
    if (/^(?:\d{4}|[+-]\d{6})(?:-\d{2}(?:-\d{2})?)?$/.test(text) ||
        /(?:[zZ]|\b(?:GMT|UTC?|[ECMP][SD]T))$/i.test(plain) ||
        (/(?:\d:\d|GMT|UTC)/i.test(plain) && /[+-]\d{1,2}(?::?\d{2})?$/.test(plain))) {
      return instant;
    }
    // Appending Z before converting avoids the machine's own DST gap.
    let wall = nativeParse(plain + 'Z');
    if (!Number.isFinite(wall)) wall = nativeParse(plain + ' GMT');
    if (!Number.isFinite(wall)) wall = instant - localOffset.call(new D(instant)) * 60000;
    return fromWall(wall);
  }

  function singleArgument(arg) {
    if (arg !== null && (typeof arg === 'object' || typeof arg === 'function')) {
      // Copy actual Date instances (including cross-frame dates) by value.
      try { return getTime.call(arg); } catch { /* ordinary object */ }
      const convert = arg[Symbol.toPrimitive];
      if (convert != null) {
        arg = Reflect.apply(convert, arg, ['default']);
      } else {
        for (const key of ['valueOf', 'toString']) {
          const method = arg[key];
          if (typeof method !== 'function') continue;
          const value = Reflect.apply(method, arg, []);
          if (value === null || (typeof value !== 'object' && typeof value !== 'function')) {
            arg = value;
            break;
          }
        }
      }
      if (arg !== null && (typeof arg === 'object' || typeof arg === 'function')) {
        throw new TypeError('Cannot convert object to primitive value');
      }
    }
    return typeof arg === 'string' ? parseLocal(arg) : arg;
  }

  function render(date, part) {
    const ms = getTime.call(date);
    if (!Number.isFinite(ms)) return 'Invalid Date';
    const d = wallDate(ms);
    const year = d.getUTCFullYear();
    const datePart = dayNames[d.getUTCDay()] + ' ' + monthNames[d.getUTCMonth()] +
      ' ' + pad(d.getUTCDate()) + ' ' + (year < 0 ? '-' : '') + pad(Math.abs(year), 4);
    if (part === 'date') return datePart;
    const minutes = Math.trunc(offsetAt(ms) / 60000);
    const gmt = (minutes < 0 ? '-' : '+') + pad(Math.floor(Math.abs(minutes) / 60)) +
      pad(Math.abs(minutes) % 60);
    const name = names.formatToParts(ms).find(p => p.type === 'timeZoneName')?.value;
    const timePart = pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()) + ':' +
      pad(d.getUTCSeconds()) + ' GMT' + gmt + (name ? ' (' + name + ')' : '');
    return part === 'time' ? timePart : datePart + ' ' + timePart;
  }

  function withLanguage(args, position = 0) {
    const requested = args[position];
    if (locale && (requested === undefined || (Array.isArray(requested) && requested.length === 0))) {
      // Proxy handlers receive a fresh argument array, never the caller's array.
      args[position] = locale;
    }
    return args;
  }

  function localized(args) {
    withLanguage(args);
    const options = args[1];
    if (options === null) return args; // Let Intl throw the native TypeError.
    const fallback = zone;
    if (options === undefined) return [args[0], { timeZone: fallback }];
    // Preserve inherited, frozen and getter-based options. Only supply a
    // default when timeZone would otherwise be undefined.
    const original = Object(options);
    return [args[0], new Proxy(Object.create(null), {
      get(_target, key) {
        const value = Reflect.get(original, key);
        return key === 'timeZone' && value === undefined ? fallback : value;
      }
    })];
  }

  function replace(object, key, value, group = replacements) {
    const descriptor = Object.getOwnPropertyDescriptor(object, key);
    if (!descriptor || !('value' in descriptor)) return;
    group.push({ object, key, descriptor, value, slot: 'value' });
  }

  function method(object, key, impl, group = replacements) {
    const original = object?.[key];
    if (typeof original !== 'function') return;
    replace(object, key, new Proxy(original, {
      apply(target, receiver, args) {
        const active = group === languageReplacements ? locale : zone;
        return active ? impl(receiver, args, target) : Reflect.apply(target, receiver, args);
      }
    }), group);
  }

  function prepareLanguage() {
    const nav = globalThis.Navigator?.prototype;
    if (nav) {
      for (const key of ['language', 'languages']) {
        const descriptor = Object.getOwnPropertyDescriptor(nav, key);
        if (!descriptor?.get) continue;
        const value = new Proxy(descriptor.get, {
          apply(target, receiver, args) {
            const native = Reflect.apply(target, receiver, args);
            if (!locale || receiver !== globalThis.navigator) return native;
            return key === 'language' ? locale : languages;
          }
        });
        languageReplacements.push({ object: nav, key, descriptor, value, slot: 'get' });
      }
    }

    // DateTimeFormat and Date#toLocale* also need timeZone, handled below.
    for (const key of ['NumberFormat', 'Collator', 'PluralRules', 'RelativeTimeFormat',
      'ListFormat', 'DisplayNames', 'Segmenter', 'DurationFormat']) {
      const Original = Intl[key];
      if (typeof Original !== 'function') continue;
      const Format = new Proxy(Original, {
        apply(target, receiver, args) {
          return Reflect.apply(target, receiver, withLanguage(args));
        },
        construct(target, args, newTarget) {
          return Reflect.construct(target, withLanguage(args), newTarget);
        }
      });
      replace(Intl, key, Format, languageReplacements);
      replace(Original.prototype, 'constructor', Format, languageReplacements);
    }

    const localize = (object, key, position = 0) => method(object, key,
      (receiver, args, original) => Reflect.apply(original, receiver, withLanguage(args, position)),
      languageReplacements);
    localize(Number.prototype, 'toLocaleString');
    localize(BigInt.prototype, 'toLocaleString');
    localize(String.prototype, 'localeCompare', 1);
    localize(String.prototype, 'toLocaleUpperCase');
    localize(String.prototype, 'toLocaleLowerCase');
    for (const name of ['ZonedDateTime', 'PlainDateTime', 'PlainDate', 'PlainTime',
      'PlainYearMonth', 'PlainMonthDay', 'Duration']) {
      localize(TemporalAPI?.[name]?.prototype, 'toLocaleString');
    }
  }

  function prepare() {
    const DateProxy = new Proxy(D, {
      apply(target, receiver, args) {
        return zone ? render(new D()) : Reflect.apply(target, receiver, args);
      },
      construct(target, args, newTarget) {
        if (zone && args.length) {
          args = [args.length === 1 ? singleArgument(args[0]) : fromWall(nativeUTC(...args))];
        }
        return Reflect.construct(target, args, newTarget);
      }
    });
    replace(window, 'Date', DateProxy);
    replace(proto, 'constructor', DateProxy);
    method(D, 'parse', (_date, args) => parseLocal(args[0]));

    for (const field of ['FullYear', 'Month', 'Date', 'Day', 'Hours', 'Minutes', 'Seconds', 'Milliseconds']) {
      const getter = proto['getUTC' + field];
      method(proto, 'get' + field, date => getter.call(wallDate(getTime.call(date))));
      if (field === 'Day') continue;
      const setter = proto['setUTC' + field];
      method(proto, 'set' + field, (date, args) => {
        const ms = getTime.call(date);
        const wall = new D(ms + offsetAt(ms));
        return setTime.call(date, fromWall(Reflect.apply(setter, wall, args)));
      });
    }
    method(proto, 'getYear', date => wallDate(getTime.call(date)).getUTCFullYear() - 1900);
    method(proto, 'setYear', (date, args) => {
      const ms = getTime.call(date);
      const year = Math.trunc(+args[0]);
      const wall = new D(ms + offsetAt(ms));
      const value = year >= 0 && year < 100 ? year + 1900 : year;
      return setTime.call(date, fromWall(wall.setUTCFullYear(value)));
    });
    method(proto, 'getTimezoneOffset', date => {
      const ms = getTime.call(date);
      return Number.isNaN(ms) ? NaN : Math.trunc(-offsetAt(ms) / 60000) || 0;
    });
    method(proto, 'toString', date => render(date));
    method(proto, 'toDateString', date => render(date, 'date'));
    method(proto, 'toTimeString', date => render(date, 'time'));
    for (const key of ['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString']) {
      method(proto, key, (date, args, original) => Reflect.apply(original, date, localized(args)));
    }

    const FormatProxy = new Proxy(F, {
      apply(target, receiver, args) {
        return Reflect.apply(target, receiver, zone ? localized(args) : args);
      },
      construct(target, args, newTarget) {
        return Reflect.construct(target, zone ? localized(args) : args, newTarget);
      }
    });
    replace(Intl, 'DateTimeFormat', FormatProxy);
    replace(F.prototype, 'constructor', FormatProxy);
    if (TemporalAPI?.Now) {
      method(TemporalAPI.Now, 'timeZoneId', () => zone);
      for (const key of ['plainDateTimeISO', 'plainDateISO', 'plainTimeISO', 'zonedDateTimeISO']) {
        method(TemporalAPI.Now, key, (receiver, args, original) =>
          Reflect.apply(original, receiver, args[0] === undefined ? [zone] : args));
      }
      method(TemporalAPI.Instant?.prototype, 'toLocaleString', (instant, args, original) =>
        Reflect.apply(original, instant, localized(args)));
    }
  }

  function setBindings(group, active) {
    for (const { object, key, descriptor, value, slot } of group) {
      // Do not overwrite unrelated changes made by the page, e.g. fake timers.
      const current = Object.getOwnPropertyDescriptor(object, key);
      if (current?.[slot] !== (active ? descriptor[slot] : value)) continue;
      Reflect.defineProperty(object, key, active ? { ...descriptor, [slot]: value } : descriptor);
    }
  }

  function change(next, nextLocale) {
    if (next !== null && (typeof next !== 'string' || !/^[A-Za-z][\w+/-]{0,79}$/.test(next))) return;
    if (nextLocale !== null && (typeof nextLocale !== 'string' || !/^[a-z]{2,3}-[A-Z]{2}$/.test(nextLocale))) return;
    if (!next) nextLocale = null;
    if (next === zone && nextLocale === locale) return;
    try {
      if (next && !nextLocale && new F().resolvedOptions().timeZone === next) next = null;
      if (next) {
        offsets = new F('en-US', { timeZone: next, timeZoneName: 'longOffset' });
        names = new F(nextLocale ?? undefined, { timeZone: next, timeZoneName: 'long' });
      }
    } catch { return; }
    const previousZone = zone;
    const previousLocale = locale;
    zone = next;
    locale = nextLocale;
    lastInstant = NaN;
    lastWall = undefined;
    if (Boolean(previousZone) !== Boolean(zone)) {
      if (!replacements.length) prepare();
      setBindings(replacements, !!zone);
    }
    if (previousLocale !== locale) {
      languages = locale ? Object.freeze([locale, locale.split('-')[0]]) : null;
      if (Boolean(previousLocale) !== Boolean(locale)) {
        if (!languageReplacements.length) prepareLanguage();
        setBindings(languageReplacements, !!locale);
      }
      window.dispatchEvent(new Event('languagechange'));
    }
  }

  window.addEventListener('ip-time-zone/profile/v2', event => {
    const profile = event.detail;
    if (profile) change(profile.zone, profile.locale);
  });
})();
