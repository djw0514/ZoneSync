import { inferLocale } from './locales.js';

const sources = [
  {
    name: 'ipwho.is',
    url: 'https://ipwho.is/?fields=success,ip,timezone.id,country_code,region_code',
    zone: data => data.success === true && data.timezone?.id
  },
  {
    name: 'ipapi.co',
    url: 'https://ipapi.co/json/',
    zone: data => !data.error && data.timezone
  }
];

export function validAddress(value) {
  if (typeof value !== 'string' || value.length > 45) return false;
  if (value.includes(':')) {
    if (!/^[\da-f:.]+$/i.test(value)) return false;
    try { return !!new URL('https://[' + value + ']/').hostname; } catch { return false; }
  }
  const octets = value.split('.');
  return octets.length === 4 && octets.every(n => /^(0|[1-9]\d{0,2})$/.test(n) && Number(n) <= 255);
}

export function validZone(value) {
  if (typeof value !== 'string' || !/^[A-Za-z][\w+/-]{0,79}$/.test(value)) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

// Each endpoint infers the address from its own connection. Do not pass any
// tab data, credentials, address from a previous lookup, or cookies to it.
export async function lookup(signal, { request = fetch, timeout = 5500 } = {}) {
  const failures = [];
  for (const source of sources) {
    signal.throwIfAborted();
    const controller = new AbortController();
    const cancel = () => controller.abort();
    signal.addEventListener('abort', cancel, { once: true });
    const timer = setTimeout(cancel, timeout);
    try {
      const response = await request(source.url, {
        signal: controller.signal,
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer'
      });
      if (!response.ok) {
        failures.push(response.status === 429 ? 'limit' : 'network');
        continue;
      }
      const data = await response.json();
      signal.throwIfAborted();
      const zone = data && source.zone(data);
      if (validAddress(data?.ip) && validZone(zone)) {
        // Retain the derived preference only, never the regional lookup data.
        const locale = inferLocale(data.country_code ?? data.country, data.region_code);
        return { provider: source.name, ip: data.ip, zone, locale };
      }
      failures.push('invalid');
    } catch (error) {
      signal.throwIfAborted();
      failures.push(error instanceof SyntaxError ? 'invalid' : 'network');
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
    }
  }
  return { error: failures.every(reason => reason === failures[0]) ? failures[0] : 'network' };
}
