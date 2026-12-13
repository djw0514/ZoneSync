// A classic script shared by the isolated content script and extension pages.
// Only the selected time zone and locale cross into the page's JavaScript world.
(() => {
  'use strict';

  function parse(input) {
    if (typeof input !== 'string' || !input.trim()) throw new Error('请输入域名或网址');
    const raw = input.trim().split(/[?#]/, 1)[0];
    if (!raw || raw.length > 2048 || /[\s\\\x00-\x1f]/.test(raw)) {
      throw new Error('网址过长或含有空格、反斜杠等无效字符');
    }
    const scheme = /^([^/]+):\/\//.exec(raw);
    const protocol = scheme ? scheme[1].toLowerCase() : '*';
    if (!['*', 'https', 'http'].includes(protocol)) throw new Error('仅支持 HTTP 或 HTTPS 网页');
    const authorityAndPath = raw.slice(scheme?.[0].length ?? 0);
    const slash = authorityAndPath.indexOf('/');
    const address = slash === -1 ? authorityAndPath : authorityAndPath.slice(0, slash);
    const wildcard = address.startsWith('*.');
    const host = address.slice(wildcard ? 2 : 0);
    const parts = /^(\[[0-9a-f:.]+\]|[^:@%*]+)(?::([0-9]{1,5}))?$/i.exec(host);
    if (!parts) throw new Error('请输入有效域名，通配符请写成 *.example.com');
    const port = parts[2] ? String(Number(parts[2])) : '';
    if (port && Number(port) > 65535) throw new Error('端口号应在 0 到 65535 之间');
    const path = slash === -1 ? '/*' : authorityAndPath.slice(slash);
    if (path.slice(0, -1).includes('*')) throw new Error('路径中的 * 只能放在末尾，例如 /work/*');
    let url;
    try {
      url = new URL('https://' + parts[1] + path);
    } catch {
      throw new Error('域名或网址格式不正确');
    }
    const hostname = url.hostname;
    const ipv6 = hostname.startsWith('[');
    if (!ipv6 && (hostname.length > 253 || hostname.split('.').some(label =>
      !/^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/i.test(label)))) {
      throw new Error('请输入有效的域名或 IP 地址');
    }
    if (wildcard && (ipv6 || /^\d+\.\d+\.\d+\.\d+$/.test(hostname))) {
      throw new Error('IP 地址不支持子域名通配符');
    }
    const pattern = protocol + '://' + (wildcard ? '*.' : '') + hostname +
      (port ? ':' + port : '') + url.pathname;
    return { protocol, hostname, wildcard, port, path: url.pathname, pattern };
  }

  function normalize(input) {
    return parse(input).pattern;
  }

  function display(pattern) {
    const short = pattern.replace(/^\*:\/\//, '');
    return parse(pattern).path === '/*' ? short.slice(0, -2) : short;
  }

  function forTab(address, pageOnly = false) {
    const url = new URL(address);
    if (!['https:', 'http:'].includes(url.protocol)) throw new Error('请打开普通网页后再添加');
    // A literal asterisk in a site URL must not accidentally become a prefix rule.
    if (pageOnly && url.pathname.includes('*')) throw new Error('网址含有 *，请手动填写匹配范围');
    return normalize(pageOnly ? url.origin + url.pathname : url.host);
  }

  function matches(rule, url) {
    if (rule.protocol !== '*' && rule.protocol + ':' !== url.protocol) return false;
    if (rule.port && rule.port !== (url.port || (url.protocol === 'http:' ? '80' : '443'))) return false;
    if (rule.hostname !== url.hostname && !(rule.wildcard && url.hostname.endsWith('.' + rule.hostname))) {
      return false;
    }
    return rule.path.endsWith('*')
      ? url.pathname.startsWith(rule.path.slice(0, -1))
      : url.pathname === rule.path;
  }

  function matchingRule(rules, address) {
    let url;
    try { url = new URL(address); } catch { return null; }
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    return rules.find(pattern => matches(parse(pattern), url)) ?? null;
  }

  function active(policy) {
    return policy.enabled && (policy.scope === 'all' || policy.rules.length > 0);
  }

  function zoneFor(policy, address) {
    if (!policy.enabled || !policy.zone) return null;
    return policy.scope === 'all' || matchingRule(policy.rules, address) ? policy.zone : null;
  }

  function earlyPatterns(policy) {
    if (policy.scope === 'all') return ['http://*/*', 'https://*/*'];
    // Chromium matches the query together with the path. Our rules deliberately
    // ignore query strings so tokens and tracking parameters never get saved.
    return [...new Set(policy.rules.flatMap(pattern =>
      pattern.endsWith('*') ? [pattern] : [pattern, pattern + '?*']))];
  }

  globalThis.ipTimeZoneRules = Object.freeze({
    normalize, display, forTab, matchingRule, active, zoneFor, earlyPatterns, parse
  });
})();
