import { zones, width } from './early/catalog.js';
import { lookup, validZone } from './providers.js';
import { defaults, intervals, rules, updatePolicy, withDefaults } from './settings.js';
import { activeLocale, locales, localeWidth } from './locales.js';
import { syncLanguageHeaders, updateLanguageTab } from './language-headers.js';

const ALARM = 'ip-time-zone-sync';
const SCRIPT = 'ip-time-zone-early';
const read = () => chrome.storage.local.get(defaults).then(withDefaults);
let pending = Promise.resolve();
let inFlight = null;

// Serialize storage changes, not network I/O. Disabling while a request is in
// flight cancels it immediately, and late replies cannot reactivate a policy.
function serialize(work, handled = false) {
  const job = pending.then(work);
  pending = job.catch(error => {
    if (!handled) console.error('时区随行', error.message);
  });
  return job;
}

async function setEarlyScript(policy) {
  const api = chrome.scripting;
  const filter = { ids: [SCRIPT] };
  const [current] = await api.getRegisteredContentScripts(filter);
  if (!rules.active(policy) || !policy.zone) {
    if (current) await api.unregisterContentScripts(filter);
    return;
  }

  const index = zones.indexOf(policy.zone);
  if (index < 0) throw new Error('新时区暂未收录，已使用异步同步');
  const language = locales.indexOf(activeLocale(policy));
  const js = [];
  if (language >= 0) {
    js.push('early/locales-' + Math.floor(language / localeWidth) + '.js',
      'early/select-' + (language % localeWidth) + '.js');
  }
  js.push('early/row-' + Math.floor(index / width) + '.js', 'early/pick-' + (index % width) + '.js');
  const next = {
    id: SCRIPT,
    js,
    matches: rules.earlyPatterns(policy),
    runAt: 'document_start',
    world: 'MAIN',
    persistAcrossSessions: true,
    allFrames: policy.scope === 'all',
    matchOriginAsFallback: policy.scope === 'all'
  };
  const sameItems = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  if (!current) await api.registerContentScripts([next]);
  else if (current.allFrames !== next.allFrames || current.matchOriginAsFallback !== next.matchOriginAsFallback ||
      !sameItems(current.js, next.js) || !sameItems([...current.matches].sort(), [...next.matches].sort())) {
    await api.updateContentScripts([next]);
  }
}

async function schedule(state) {
  const alarm = await chrome.alarms.get(ALARM);
  if (!rules.active(state.policy)) {
    if (alarm) await chrome.alarms.clear(ALARM);
  } else if (alarm?.periodInMinutes !== state.minutes) {
    await chrome.alarms.create(ALARM, { periodInMinutes: state.minutes });
  }
}

async function commit(state) {
  try {
    await syncLanguageHeaders(state.policy);
    state.headerError = false;
  } catch {
    state.headerError = true;
  }
  try {
    await setEarlyScript(state.policy);
    state.earlyError = false;
  } catch {
    // Never keep an outdated allowlist active when a registration fails.
    await chrome.scripting.unregisterContentScripts().catch(() => {});
    state.earlyError = true;
  }
  await chrome.storage.local.set(state);
  await schedule(state);
  const active = rules.active(state.policy);
  const warning = state.headerError || (active && (state.error || state.earlyError));
  const title = !state.policy.enabled ? '已暂停' : !active ? '等待添加网站' :
    state.policy.zone ?? '等待同步';
  await Promise.all([
    chrome.action.setTitle({ title: '时区随行 · ' + title }),
    chrome.action.setBadgeText({ text: warning ? '!' : active ? '' : 'OFF' }),
    chrome.action.setBadgeBackgroundColor({ color: warning ? '#B95413' : '#68768B' })
  ]);
}

async function finish(controller, result) {
  if (controller !== inFlight) return;
  try {
    const state = await read();
    if (!rules.active(state.policy)) return;
    state.lastAttempt = Date.now();
    state.error = result.error ?? null;
    if (!result.error) {
      state.policy = { ...state.policy, zone: result.zone, locale: result.locale };
      state.lastSuccess = state.lastAttempt;
      state.provider = result.provider;
      await chrome.storage.session.set({ ip: result.ip });
    }
    await commit(state);
  } finally {
    inFlight = null;
    await chrome.storage.session.set({ checking: false });
  }
}

async function start(reason) {
  if (inFlight) return;
  const state = await read();
  if (!rules.active(state.policy)) return;
  const age = Date.now() - state.lastAttempt;
  if (reason === 'online' && age >= 0 && age < 30000) return;
  if (reason === 'alarm' && age >= 0 && age < 15000) return;

  const controller = new AbortController();
  await chrome.storage.session.set({ checking: true });
  inFlight = controller;
  lookup(controller.signal).then(
    result => serialize(() => finish(controller, result)),
    () => serialize(() => finish(controller, { error: 'network' }))
  ).catch(() => {});
}

async function configure(action) {
  const state = await read();
  const wasActive = rules.active(state.policy);
  if (action.type === 'minutes') {
    if (!intervals.includes(action.value)) throw new Error('请选择有效的同步间隔');
    state.minutes = action.value;
  } else {
    state.policy = updatePolicy(state.policy, action);
  }
  const active = rules.active(state.policy);
  if (!active) {
    inFlight?.abort();
    inFlight = null;
    await chrome.storage.session.set({ ip: null, checking: false });
    state.policy.zone = null;
    state.policy.locale = null;
    Object.assign(state, { error: null, lastAttempt: 0, lastSuccess: 0, provider: null });
  }
  await commit(state);
  if (active && !wasActive) await start('enabled');
}

async function injectExistingTabs() {
  // On installation, manifest scripts only run in future documents. Reuse
  // these same scripts for existing tabs without reloading unsaved work.
  const tabs = await chrome.tabs.query({ discarded: false });
  await Promise.allSettled(tabs.filter(tab => tab.id >= 0).map(async tab => {
    const target = { tabId: tab.id, allFrames: true };
    await chrome.scripting.executeScript({ target, world: 'MAIN', files: ['page.js'], injectImmediately: true });
    await chrome.scripting.executeScript({ target, world: 'ISOLATED', files: ['rules.js', 'bridge.js'], injectImmediately: true });
  }));
}

chrome.runtime.onInstalled.addListener(() => {
  serialize(() => start('install'));
  injectExistingTabs().catch(() => {});
});
chrome.runtime.onStartup.addListener(() => serialize(() => start('startup')));
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === ALARM) serialize(() => start('alarm'));
});

// Only tab IDs of currently selected pages are used for request matching.
// No addresses are stored, and matching never initiates an IP lookup.
// A tab's "loading" notification can arrive after its first inline fetch.
// Start updating when the top-level response arrives. Do not subscribe to
// bodies, headers, subresource requests or blocking events. A redirect or
// no-content response does not itself replace the currently active document.
const documents = { urls: ['http://*/*', 'https://*/*'], types: ['main_frame'] };
const provisional = new Map();
function clearProvisional(tabId) {
  clearTimeout(provisional.get(tabId));
  provisional.delete(tabId);
}

async function prepareTab(tabId, url) {
  const changed = await updateLanguageTab(tabId, url);
  if (!changed && !provisional.has(tabId)) return;
  // A download may produce a response without committing a document or
  // emitting any tab updates. Check the actual page if no commit follows.
  clearProvisional(tabId);
  const timer = setTimeout(() => serialize(async () => {
    if (provisional.get(tabId) !== timer) return;
    provisional.delete(tabId);
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    await updateLanguageTab(tabId, tab?.url);
  }), 250);
  provisional.set(tabId, timer);
}

function committedTab(tabId, url) {
  clearProvisional(tabId);
  return updateLanguageTab(tabId, url);
}

chrome.webRequest.onHeadersReceived.addListener(({ tabId, frameId, url, statusCode }) => {
  if (tabId < 0 || frameId !== 0 || statusCode === 204 || statusCode === 205 ||
      (statusCode >= 300 && statusCode < 400 && statusCode !== 304)) return;
  serialize(() => prepareTab(tabId, url));
}, documents);

// The committed tab URL is authoritative for redirects, failed navigations,
// downloads and same-document changes (pushState, back/forward, etc.).
chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (change.url !== undefined || change.status === 'loading' || change.status === 'complete') {
    serialize(() => committedTab(tabId, change.url ?? tab.url));
  }
});
chrome.tabs.onRemoved.addListener(tabId => {
  serialize(() => committedTab(tabId, null));
});
chrome.tabs.onReplaced.addListener((newId, oldId) => {
  serialize(async () => {
    await committedTab(oldId, null);
    const tab = await chrome.tabs.get(newId).catch(() => null);
    if (tab) await committedTab(newId, tab.url);
  });
});

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (!message || sender.id !== chrome.runtime.id) return;
  const tabId = sender.tab?.id;
  if (tabId >= 0 && message.type === 'frame-zone') {
    Promise.all([read(), chrome.tabs.get(tabId)]).then(([state, tab]) =>
      respond(rules.zoneFor(state.policy, tab.url))).catch(() => respond(null));
    return true;
  }
  if (tabId >= 0 && sender.frameId === 0) {
    if (message.type === 'top-moved') {
      chrome.tabs.sendMessage(tabId, { type: 'refresh-frame' }).catch(() => {});
      return;
    }
    if (message.type === 'online') {
      serialize(() => start('online'));
      return;
    }
  }
  if (!sender.url?.startsWith(chrome.runtime.getURL(''))) return;
  // Validation failures are displayed to the user by the popup.
  serialize(() => message.type === 'sync' ? start('manual') : configure(message), true)
    .then(() => respond({ ok: true }), error => respond({ ok: false, error: error.message }));
  return true;
});

// Alarms and dynamic registrations can be lost across browser/extension updates.
// Reconcile them on a cold start without polling for every opened tab.
serialize(async () => {
  const state = await read();
  if (state.policy.zone && !validZone(state.policy.zone)) state.policy.zone = null;
  if (!state.policy.zone || !locales.includes(state.policy.locale)) state.policy.locale = null;
  await chrome.storage.session.set({ checking: false });
  await commit(state);
});
