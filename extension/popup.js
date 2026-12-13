import { defaults, intervals, rules, withDefaults } from './settings.js';
import { activeLocale } from './locales.js';

const byId = id => document.getElementById(id);
const systemZone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
const languageNames = new Intl.DisplayNames('zh-CN', { type: 'language' });
const messages = {
  invalid: '查询结果无效',
  limit: '查询服务已限流',
  network: '暂时无法查询出口 IP'
};

let state = defaults;
let session = {};
let current = null;
let showAddress = false;
let clockZone, clock, date, offset, shortDate;
let readVersion = 0;
let toastTimer;
let lastRules, lastScope;
let openView = 'home';

function setView(view) {
  openView = view;
  for (const main of document.querySelectorAll('main')) main.hidden = main.id !== view;
  window.scrollTo(0, 0);
  byId('feedback').hidden = true;
  if (view === 'sites') byId('rule').focus({ preventScroll: true });
  else if (view === 'about') document.querySelector('#about .back').focus();
  else byId('manage').focus({ preventScroll: true });
}

function notify(message, error = false) {
  if (openView === 'sites') {
    byId('feedback').textContent = message;
    byId('feedback').classList.toggle('error', error);
    byId('feedback').hidden = false;
    return;
  }
  byId('toast').textContent = message;
  byId('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { byId('toast').hidden = true; }, 2600);
}

function tick() {
  if (!clock || openView !== 'home') return;
  const now = new Date();
  const time = clock.format(now);
  byId('hm').textContent = time.slice(0, 5);
  byId('seconds').textContent = time.slice(5);
  byId('date').textContent = date.format(now).replace('星期', ' 星期');
  const label = offset.formatToParts(now).find(part => part.type === 'timeZoneName').value;
  byId('offset').textContent = label === 'GMT' ? 'UTC+00:00' : label.replace('GMT', 'UTC');
}

function clockFor(timeZone) {
  if (clockZone !== timeZone) {
    clockZone = timeZone;
    clock = new Intl.DateTimeFormat('en-GB', { timeZone, hourCycle: 'h23',
      hour: '2-digit', minute: '2-digit', second: '2-digit' });
    date = new Intl.DateTimeFormat('zh-CN', { timeZone, month: 'long', day: 'numeric', weekday: 'long' });
    shortDate = new Intl.DateTimeFormat('zh-CN', { timeZone, month: 'numeric', day: 'numeric' });
    offset = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' });
  }
  tick();
}

function renderAddress() {
  const ip = session.ip;
  byId('ip-label').textContent = ip && state.error ? '上次出口 IP' : '出口 IP';
  const mask = ip?.includes(':') ? ip.split(':').slice(0, 2).join(':') + ':••••:…'
    : ip?.split('.').slice(0, 2).join('.') + '.•••.•••';
  byId('ip').textContent = ip ? (showAddress ? ip : mask)
    : !rules.active(state.policy) ? '未检测' : session.checking ? '检测中…' : '暂无结果';
  const button = byId('reveal');
  button.hidden = !ip;
  button.title = showAddress ? '隐藏完整 IP' : '显示完整 IP';
  button.setAttribute('aria-label', button.title);
  button.querySelector('use').setAttribute('href', showAddress ? '#eye-off' : '#eye');
}

function showStatus(text, kind = '') {
  byId('status').textContent = text;
  byId('dot').className = kind;
}

function renderSync() {
  const { policy, lastSuccess, provider, error, earlyError, headerError, minutes } = state;
  const active = rules.active(policy);
  const busy = session.checking && active;
  const zone = active && policy.zone;
  clockFor(zone || systemZone);
  byId('zone').textContent = zone || '系统时区 · ' + systemZone;
  document.querySelector('.hero').classList.toggle('inactive', !zone);
  byId('enabled').disabled = false;
  byId('enabled').checked = policy.enabled;
  byId('language-enabled').checked = policy.languageEnabled;
  byId('language-enabled').disabled = !policy.enabled;
  const language = activeLocale(policy);
  byId('locale').hidden = !language;
  byId('locale').textContent = language ?? '';
  byId('language-name').textContent = language ? languageNames.of(language.split('-')[0])
    : !policy.enabled || !policy.languageEnabled ? '浏览器默认'
    : zone ? '地区未知，使用原语言' : '等待检测';
  byId('minutes').value = String(minutes);
  byId('sync').disabled = !active || !!busy;
  byId('sync').classList.toggle('busy', !!busy);
  byId('sync').querySelector('span').textContent = busy ? '同步中' : '立即同步';
  byId('provider').textContent = provider || '尚未同步';
  byId('system-zone').textContent = systemZone;
  const time = lastSuccess ? clock.format(lastSuccess) : '';
  const when = lastSuccess ? shortDate.format(lastSuccess) + ' ' + time : '';
  byId('success-at').textContent = when || '尚未同步';
  let note = '';
  if (!policy.enabled) showStatus('已暂停，使用系统时区');
  else if (!active) showStatus('添加指定网站后开始同步');
  else if (busy) showStatus('正在检测出口 IP', 'wait');
  else if (error) {
    showStatus(lastSuccess ? '上次成功 ' + when : '尚未同步成功', 'warn');
    note = (messages[error] || '查询失败') + (zone ? '，沿用上次同步结果。' : '，暂用浏览器默认设置。');
  } else if (lastSuccess) showStatus('已同步 · ' + time, 'success');
  else showStatus('等待首次检测', 'wait');
  if (active && earlyError) note += '网页可能在加载后才应用设置。';
  if (headerError) note += '语言请求头未能同步，请重新加载扩展。';
  byId('notice').textContent = note;
  byId('notice').hidden = !note;
  renderAddress();
}

function renderSites() {
  const { policy } = state;
  const all = policy.scope === 'all';
  const items = policy.rules;
  const host = byId('host');
  const status = byId('site-status');
  const match = current && rules.matchingRule(items, current.href);
  const included = current && (all || !!match);
  const effective = included && policy.enabled && policy.zone;
  document.querySelector('input[name="scope"][value="' + policy.scope + '"]').checked = true;
  host.textContent = current ? current.host : '此页面不支持扩展';
  host.title = current ? current.host + current.pathname : '';
  status.textContent = !current ? '' : !policy.enabled ? '已暂停' : !included ? '未启用'
    : effective ? '已启用' : '待同步';
  status.classList.toggle('on', !!effective);
  status.title = !all && match ? '命中规则 ' + rules.display(match) : '';
  byId('quick-add').hidden = !current || all || !!match;
  byId('count').textContent = String(items.length);
  byId('rule-total').textContent = items.length + ' 条规则';
  byId('all-hint').hidden = !all;
  byId('shortcuts').hidden = !current;
  if (current) {
    byId('current-url').textContent = host.title;
    byId('current-url').title = host.title;
    const site = byId('add-site');
    try {
      site.disabled = items.includes(rules.forTab(current.href));
      site.textContent = site.disabled ? '已添加整个网站' : '添加整个网站';
    } catch {
      site.disabled = true;
      site.textContent = '无法添加此域名';
      byId('quick-add').hidden = true;
    }
    byId('add-page').disabled = !!match;
    byId('add-page').textContent = match ? '已包含此页面' : '仅添加此页面';
  }

  const key = JSON.stringify(items);
  if (lastRules === key && lastScope === policy.scope) return;
  lastRules = key;
  lastScope = policy.scope;
  byId('empty').hidden = !!items.length;
  byId('empty').textContent = all ? '清单为空，切换到“仅指定网站”后将暂停同步。'
    : '清单为空。添加网站后将自动开始同步。';
  const fragment = document.createDocumentFragment();
  for (const rule of items.slice().reverse()) {
    const li = document.createElement('li');
    li.className = 'row between';
    const title = document.createElement('span');
    title.textContent = rules.display(rule);
    title.title = rule;
    const remove = document.createElement('button');
    remove.className = 'icon';
    remove.title = '移除 ' + title.textContent;
    remove.setAttribute('aria-label', remove.title);
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const use = document.createElementNS(icon.namespaceURI, 'use');
    use.setAttribute('href', '#close');
    icon.append(use);
    remove.append(icon);
    remove.addEventListener('click', () => change('remove', rule, '已移除规则'));
    li.append(title, remove);
    fragment.append(li);
  }
  byId('rule-list').replaceChildren(fragment);
}

async function reload() {
  const version = ++readVersion;
  const [settings, temp] = await Promise.all([
    chrome.storage.local.get(defaults), chrome.storage.session.get(['checking', 'ip'])
  ]);
  if (version !== readVersion) return;
  if (session.ip !== temp.ip) showAddress = false;
  state = withDefaults(settings);
  session = temp;
  renderSync();
  renderSites();
}

async function change(type, value, feedback) {
  try {
    const reply = await chrome.runtime.sendMessage({ type, value });
    if (!reply?.ok) throw new Error(reply?.error || '操作失败，请重试');
    await reload();
    if (feedback) notify(feedback);
    return true;
  } catch (error) {
    notify(error.message || '操作失败，请重新打开扩展', true);
    await reload();
    return false;
  }
}

function addCurrent(page) {
  try {
    if (current) change('add', rules.forTab(current.href, page), page ? '已添加此页面' : '已添加整个网站');
  } catch (error) {
    notify(error.message, true);
  }
}

for (const min of intervals) {
  byId('minutes').add(new Option(min === 60 ? '每 1 小时' : '每 ' + min + ' 分钟', min));
}
byId('enabled').addEventListener('change', event => change('enabled', event.target.checked));
byId('language-enabled').addEventListener('change', event =>
  change('language', event.target.checked, '语言设置已更新，刷新网页可重新请求内容'));
byId('minutes').addEventListener('change', event => change('minutes', Number(event.target.value)));
for (const radio of document.querySelectorAll('[name="scope"]')) {
  radio.addEventListener('change', () => change('scope', radio.value));
}
byId('manage').addEventListener('click', () => setView('sites'));
byId('help').addEventListener('click', () => setView('about'));
byId('use-list').addEventListener('click', () => change('scope', 'list', '已切换到仅指定网站'));
byId('quick-add').addEventListener('click', () => addCurrent(false));
byId('add-site').addEventListener('click', () => addCurrent(false));
byId('add-page').addEventListener('click', () => addCurrent(true));
for (const back of document.querySelectorAll('.back')) {
  back.addEventListener('click', () => { setView('home'); tick(); });
}
byId('sync').addEventListener('click', () => change('sync'));
byId('reveal').addEventListener('click', () => { showAddress = !showAddress; renderAddress(); });
byId('rule-form').addEventListener('submit', async event => {
  event.preventDefault();
  const field = byId('rule');
  const value = field.value;
  if (await change('add', value, '已添加规则') && field.value === value) {
    field.value = '';
    byId('rule-list').scrollTop = 0;
  }
  field.focus();
});

chrome.storage.onChanged.addListener(() => reload());
async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.url && /^https?:\/\//.test(tab.url)) {
    const url = new URL(tab.url);
    const restricted = url.hostname === 'chromewebstore.google.com' ||
      (url.hostname === 'chrome.google.com' && url.pathname.startsWith('/webstore')) ||
      (url.hostname === 'microsoftedge.microsoft.com' && url.pathname.startsWith('/addons'));
    if (!restricted) current = url;
  }
  await reload();
  setInterval(tick, 1000);
}
init().catch(() => notify('无法加载设置，请重新打开扩展', true));
