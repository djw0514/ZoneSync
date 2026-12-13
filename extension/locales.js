// Regional defaults for web content. Start with Unicode likely subtags and
// provide a widely supported alternative where a locale is absent from ICU.
// These are language preferences, not assumptions about the user's identity.
const defaults = `
  en-AC ca-AD ar-AE fa-AF en-AG en-AI sq-AL hy-AM pt-AO es-AR en-AS de-AT en-AU nl-AW sv-AX az-AZ
  bs-BA en-BB bn-BD nl-BE fr-BF bg-BG ar-BH fr-BI fr-BJ fr-BL en-BM ms-BN es-BO nl-BQ pt-BR en-BS dz-BT en-BW be-BY en-BZ
  en-CA en-CC fr-CD fr-CF fr-CG de-CH fr-CI en-CK es-CL fr-CM zh-CN es-CO en-CQ es-CR es-CU pt-CV nl-CW en-CX el-CY cs-CZ
  de-DE en-DG fr-DJ da-DK en-DM es-DO ar-DZ
  es-EA es-EC et-EE ar-EG ar-EH ti-ER es-ES am-ET
  fi-FI en-FJ en-FK en-FM fo-FO fr-FR
  fr-GA en-GB en-GD ka-GE fr-GF en-GG en-GH en-GI kl-GL en-GM fr-GN fr-GP es-GQ el-GR es-GT en-GU pt-GW en-GY
  zh-HK es-HN hr-HR fr-HT hu-HU
  es-IC id-ID en-IE he-IL en-IM hi-IN en-IO ar-IQ fa-IR is-IS it-IT
  en-JE en-JM ar-JO ja-JP
  sw-KE ky-KG km-KH en-KI ar-KM en-KN ko-KP ko-KR ar-KW en-KY kk-KZ
  lo-LA ar-LB en-LC de-LI si-LK en-LR en-LS lt-LT fr-LU lv-LV ar-LY
  ar-MA fr-MC ro-MD sr-ME fr-MF mg-MG en-MH mk-MK fr-ML my-MM mn-MN zh-MO en-MP fr-MQ ar-MR en-MS mt-MT fr-MU en-MV en-MW es-MX ms-MY pt-MZ
  en-NA fr-NC fr-NE en-NF en-NG es-NI nl-NL nb-NO ne-NP en-NR en-NU en-NZ
  ar-OM
  es-PA es-PE fr-PF en-PG fil-PH ur-PK pl-PL fr-PM en-PN es-PR ar-PS pt-PT en-PW es-PY
  ar-QA
  fr-RE ro-RO sr-RS ru-RU rw-RW
  ar-SA en-SB fr-SC ar-SD sv-SE en-SG en-SH sl-SI nb-SJ sk-SK en-SL it-SM fr-SN so-SO nl-SR en-SS pt-ST es-SV en-SX ar-SY en-SZ
  en-TA en-TC fr-TD fr-TF fr-TG th-TH tg-TJ en-TK pt-TL tk-TM ar-TN to-TO tr-TR en-TT en-TV zh-TW sw-TZ
  uk-UA en-UG en-UM en-US es-UY uz-UZ
  it-VA en-VC es-VE en-VG en-VI vi-VN en-VU
  fr-WF en-WS sq-XK ar-YE fr-YT en-ZA en-ZM en-ZW
`.trim().split(/\s+/);

const byCountry = new Map(defaults.map(tag => [tag.split('-')[1], tag]));
const overrides = new Map([
  ['CA-QC', 'fr-CA'],
  ['CH-GE', 'fr-CH'], ['CH-VD', 'fr-CH'], ['CH-NE', 'fr-CH'], ['CH-JU', 'fr-CH'],
  ['CH-TI', 'it-CH'],
  ['BE-WAL', 'fr-BE'], ['BE-WHT', 'fr-BE'], ['BE-WLG', 'fr-BE'],
  ['BE-WLX', 'fr-BE'], ['BE-WNA', 'fr-BE'], ['BE-WBR', 'fr-BE']
]);

export const locales = [...new Set([...defaults, ...overrides.values()])].sort();
export const localeWidth = Math.ceil(Math.sqrt(locales.length));

export function inferLocale(countryCode, regionCode) {
  if (typeof countryCode !== 'string' || !/^[A-Za-z]{2}$/.test(countryCode)) return null;
  const code = countryCode.toUpperCase();
  const country = code === 'UK' ? 'GB' : code;
  const region = typeof regionCode === 'string' && /^[a-z0-9-]{1,8}$/i.test(regionCode)
    ? regionCode.toUpperCase() : '';
  const key = region.startsWith(country + '-') ? region : country + '-' + region;
  const tag = overrides.get(key) ?? byCountry.get(country);
  if (!tag || !Intl.DateTimeFormat.supportedLocalesOf(tag).length) return null;
  return tag;
}

export function activeLocale(policy) {
  if (!policy.enabled || !policy.zone || !policy.languageEnabled ||
      (policy.scope !== 'all' && !policy.rules.length)) return null;
  return locales.includes(policy.locale) ? policy.locale : null;
}
