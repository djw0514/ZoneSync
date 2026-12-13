import { activeLocale } from './locales.js';
import { rules } from './settings.js';

// Chrome evaluates these conditions in its network layer. No request bodies,
// response contents, authentication headers or cookies pass through this code.
const SESSION_ID = 1;
const escapeRegex = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function headerValue(locale) {
  return locale + ',' + locale.split('-')[0] + ';q=0.9';
}

function actionFor(locale) {
  return {
    type: 'modifyHeaders',
    requestHeaders: [{ header: 'accept-language', operation: 'set', value: headerValue(locale) }]
  };
}

// Anchoring both the authority and the page path avoids broadening e.g.
// example.com/a to sub.example.com, example.com/abc or example.com.bad.test.
export function navigationRegex(pattern) {
  const { protocol, hostname, port, wildcard, path } = rules.parse(pattern);
  const host = (wildcard ? '([a-z0-9_-]+\\.)*' : '') + escapeRegex(hostname);
  let authority;
  if (!port) {
    authority = (protocol === '*' ? 'https?' : protocol) + '://' + host + '(:[0-9]+)?';
  } else {
    const protocols = protocol === '*' ? ['http', 'https'] : [protocol];
    const options = protocols.map(scheme => {
      const standard = port === (scheme === 'https' ? '443' : '80');
      return scheme + '://' + host + (standard ? '(:' + port + ')?' : ':' + port);
    });
    authority = '(' + options.join('|') + ')';
  }
  const resource = path.endsWith('*') ? escapeRegex(path.slice(0, -1)) : escapeRegex(path) + '([?#]|$)';
  return '^' + authority + resource;
}

export function documentRules(policy) {
  const locale = activeLocale(policy);
  if (!locale) return [];
  const patterns = policy.scope === 'all' ? ['^https?://'] : policy.rules.map(navigationRegex);
  return patterns.map((regexFilter, i) => ({
    id: i + 1, priority: 1, action: actionFor(locale),
    condition: { regexFilter, isUrlFilterCaseSensitive: true, resourceTypes: ['main_frame'] }
  }));
}

// The main navigation is matched by destination URL, before any of the new
// page's scripts run. Its subrequests should follow the address bar instead
// of matching e.g. a shared CDN or an iframe's unrelated domain.
export function resourceRules(policy, tabIds) {
  const locale = activeLocale(policy);
  if (!locale || (policy.scope === 'list' && !tabIds.size)) return [];
  const selection = policy.scope === 'all' ? { excludedTabIds: [-1] } : { tabIds: [...tabIds] };
  return [{
    id: SESSION_ID, priority: 1, action: actionFor(locale),
    condition: { urlFilter: '|http', excludedResourceTypes: ['main_frame'], ...selection }
  }];
}

let lastConfiguration;
let scopedPolicy;
let selectedTabs = new Set();

async function setResources(policy, tabIds) {
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [SESSION_ID], addRules: resourceRules(policy, tabIds)
  });
}

export async function syncLanguageHeaders(policy) {
  const api = chrome.declarativeNetRequest;
  const locale = activeLocale(policy);
  const scoped = !!locale && policy.scope === 'list';
  const signature = JSON.stringify([locale, scoped ? policy.rules : null]);
  if (lastConfiguration === signature) return;
  if (!api) {
    if (locale) throw new Error('此浏览器不支持同步语言请求头');
    return;
  }

  lastConfiguration = undefined;
  scopedPolicy = null;
  selectedTabs = new Set();
  const existing = await api.getDynamicRules();
  const removeRuleIds = existing.map(rule => rule.id);
  try {
    const addRules = documentRules(policy);
    if (removeRuleIds.length || addRules.length) {
      await api.updateDynamicRules({ removeRuleIds, addRules });
    }
    if (scoped) {
      for (const tab of await chrome.tabs.query({})) {
        if (tab.id >= 0 && rules.matchingRule(policy.rules, tab.url)) selectedTabs.add(tab.id);
      }
    }
    await setResources(policy, selectedTabs);
    scopedPolicy = scoped ? policy : null;
    lastConfiguration = signature;
  } catch (error) {
    // A failed replacement must never leave old, broader language rules active.
    await Promise.allSettled([
      api.getDynamicRules().then(list => api.updateDynamicRules({ removeRuleIds: list.map(r => r.id) })),
      api.updateSessionRules({ removeRuleIds: [SESSION_ID] })
    ]);
    throw error;
  }
}

// All calls are serialized with policy changes by the background worker.
export async function updateLanguageTab(tabId, url) {
  if (!scopedPolicy || tabId < 0) return;
  const selected = !!url && !!rules.matchingRule(scopedPolicy.rules, url);
  if (selected === selectedTabs.has(tabId)) return;
  const next = new Set(selectedTabs);
  if (selected) next.add(tabId);
  else next.delete(tabId);
  try {
    await setResources(scopedPolicy, next);
    selectedTabs = next;
    return true;
  } catch {
    lastConfiguration = undefined;
    await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [SESSION_ID] }).catch(() => {});
    selectedTabs.clear();
    await chrome.storage.local.set({ headerError: true });
  }
}
