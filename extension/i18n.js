// Current language, shared by the popup, the account page and the service worker.
export let lang = 'ar';
export const L = (ar, en) => lang === 'en' ? en : ar;
export const ready = chrome.storage.local.get('lang').then(r => { if (r.lang === 'en') lang = 'en'; });
const watchers = [];
export const onLang = fn => watchers.push(fn);
chrome.storage.onChanged.addListener((c, area) => {
  if (area !== 'local' || !c.lang) return;
  lang = c.lang.newValue === 'en' ? 'en' : 'ar';
  watchers.forEach(fn => fn());
});
export const applyDir = () => { document.documentElement.lang = lang; document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr'; };
