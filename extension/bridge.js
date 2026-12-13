// This runs in Chrome's isolated world. No message from the site can change
// extension settings, trigger arbitrary requests or read the user's list.
(() => {
  'use strict';
  if (globalThis.ipTimeZoneBridge === 2) return;
  globalThis.ipTimeZoneBridge = 2;

  const rules = globalThis.ipTimeZoneRules;
  const isTop = window === window.top;
  let policy;
  let revision = 0;
  let lastZone, lastLocale;

  function apply(zone) {
    const locale = zone && policy?.languageEnabled ? policy.locale ?? null : null;
    if (lastZone === zone && lastLocale === locale) return;
    lastZone = zone;
    lastLocale = locale;
    window.dispatchEvent(new CustomEvent('ip-time-zone/profile/v2', { detail: { zone, locale } }));
  }

  async function refresh(next) {
    const ticket = ++revision;
    try {
      const value = next ?? (await chrome.storage.local.get('policy')).policy;
      if (ticket !== revision) return;
      policy = value;
      if (!policy?.enabled || !policy.zone) return apply(null);
      if (policy.scope === 'all') return apply(policy.zone);
      let address;
      try {
        address = window.top.location.href;
      } catch {
        // Never match a third-party iframe against its own URL in list mode.
        // The worker checks the tab's top-level address and returns only a zone.
        const zone = await chrome.runtime.sendMessage({ type: 'frame-zone' });
        if (ticket === revision) apply(zone ?? null);
        return;
      }
      apply(rules.zoneFor(policy, address));
    } catch {
      if (ticket === revision && chrome.runtime?.id) apply(null);
    }
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.policy) refresh(changes.policy.newValue);
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted && chrome.runtime?.id) refresh();
  });
  if (isTop) {
    const notify = type => {
      if (chrome.runtime?.id) chrome.runtime.sendMessage({ type }).catch(() => {});
    };
    const moved = () => {
      if (policy?.scope !== 'list' || !policy.enabled || !chrome.runtime?.id) return;
      refresh(policy);
      if (window.frames.length) notify('top-moved');
    };
    if (window.navigation) window.navigation.addEventListener('currententrychange', moved);
    else window.addEventListener('popstate', moved);
    window.addEventListener('online', event => {
      if (event.isTrusted && policy && rules.active(policy)) notify('online');
    });
  } else {
    chrome.runtime.onMessage.addListener(message => {
      if (message?.type === 'refresh-frame') refresh();
    });
  }
  refresh();
})();
