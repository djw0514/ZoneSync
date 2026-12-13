import './rules.js';

export const rules = globalThis.ipTimeZoneRules;
export const intervals = [2, 5, 15, 30, 60];
export const defaults = {
  policy: { enabled: true, scope: 'all', rules: [], zone: null, languageEnabled: true, locale: null },
  minutes: 5,
  lastSuccess: 0,
  lastAttempt: 0,
  provider: null,
  error: null,
  earlyError: false,
  headerError: false
};

// chrome.storage defaults apply only to top-level keys. Merge the nested
// policy for existing 1.0.0 installations without resetting their site list.
export function withDefaults(saved) {
  return { ...defaults, ...saved, policy: { ...defaults.policy, ...saved.policy } };
}

export function updatePolicy(policy, action) {
  switch (action.type) {
    case 'enabled':
      if (typeof action.value !== 'boolean') break;
      return { ...policy, enabled: action.value, zone: action.value ? policy.zone : null,
        locale: action.value ? policy.locale : null };
    case 'language':
      if (typeof action.value !== 'boolean') break;
      return { ...policy, languageEnabled: action.value };
    case 'scope':
      if (!['all', 'list'].includes(action.value)) break;
      return { ...policy, scope: action.value };
    case 'add': {
      const pattern = rules.normalize(action.value);
      if (policy.rules.includes(pattern)) throw new Error('这条规则已在清单中');
      return { ...policy, rules: [...policy.rules, pattern] };
    }
    case 'remove':
      if (typeof action.value !== 'string') break;
      return { ...policy, rules: policy.rules.filter(rule => rule !== action.value) };
  }
  throw new Error('设置无效，请重试');
}
