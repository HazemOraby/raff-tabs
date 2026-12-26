import { L } from './i18n.js';
export const COLORS = ['blue','green','orange','purple','red','cyan','pink','yellow','grey'];
const OK = /^(https?|file|chrome|brave|edge|vivaldi|about|view-source|chrome-extension):/i;
const BLANK = /^(chrome|brave|edge|vivaldi|about):(\/\/)?(newtab|blank|new-tab-page|startpage)/i;
export const savable = u => typeof u === 'string' && OK.test(u) && !BLANK.test(u) && !u.startsWith(chrome.runtime.getURL(''));

export async function read(key, dflt = []) {
  return (await chrome.storage.local.get(key))[key] ?? dflt;
}
// One lock for every write, shared by the popup and the service worker.
export const locked = fn => navigator.locks.request('raff', fn);
export const mutate = (key, fn) => locked(async () => {
  const next = await fn(await read(key));
  await chrome.storage.local.set({ [key]: next });
  return next;
});

// Which account each open tab belongs to: { tabId: accountId }. Brave does not tell
// extensions a tab's container, so we remember it for the tabs we open ourselves.
export const tabAccs = async () => (await chrome.storage.session.get('accs')).accs ?? {};
export const seedUrl = id => chrome.runtime.getURL('account.html?acc=' + id);

export const settings = async () => ({ backup: true, sync: true, ...await read('settings', {}) });

/* Site rules: { account.sites: ['github.com'] } also covers subdomains. */
export function siteOf(text) {
  try {
    const host = new URL(/^[a-z]+:\/\//i.test(text) ? text : 'https://' + text).hostname.replace(/^www\./, '');
    return host.includes('.') ? host : null;
  } catch { return null; }
}
// Sign-in pages are left alone: moving them mid-login would break the login.
const LOGIN = /^(accounts|login|auth|sso|id|appleid|signin|oauth)\./i;
export function ruleFor(url, accounts) {
  if (!/^https?:/.test(url)) return null;
  const { hostname, pathname } = new URL(url);
  if (LOGIN.test(hostname) || /\/oauth/i.test(pathname)) return null;
  const host = hostname.replace(/^www\./, '');
  return accounts.find(a => a.sites?.some(s => host === s || host.endsWith('.' + s))) ?? null;
}

export const backupText = async () => JSON.stringify({
  raff: 3,
  groups: (await read('groups')).map(({ before, ...g }) => g),
  accounts: (await read('accounts')).map(({ linked, ...a }) => a)
}, null, 1);

export const BACKUPS = 'Raff backups';
const PREFIX = 'data:application/json;base64,';
export const toDataUrl = text => PREFIX + btoa(Array.from(new TextEncoder().encode(text), b => String.fromCharCode(b)).join(''));
export const fromDataUrl = url => new TextDecoder().decode(Uint8Array.from(atob(decodeURIComponent(url.slice(PREFIX.length))), c => c.charCodeAt(0)));
export const backupFolder = async () => (await chrome.bookmarks.search({ title: BACKUPS })).find(b => !b.url);
export async function backups() {   // newest first
  const folder = await backupFolder();
  return folder ? (await chrome.bookmarks.getChildren(folder.id)).filter(b => b.url?.startsWith(PREFIX)).sort((a, b) => b.dateAdded - a.dateAdded) : [];
}

export const autoName = () => new Intl.DateTimeFormat(L('ar-EG', 'en-GB'), { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' }).format(new Date());

export async function pack(tabs) {
  const meta = new Map(), accs = await tabAccs();
  for (const id of new Set(tabs.map(t => t.groupId).filter(id => id > -1))) {
    try { const g = await chrome.tabGroups.get(id); meta.set(id, { k: id, title: g.title || '', color: g.color }); } catch {}
  }
  return tabs.map(t => ({ t, url: t.url || t.pendingUrl })).filter(x => savable(x.url)).map(({ t, url }) => {
    const o = { url, title: t.title || url };
    if (t.pinned) o.pinned = true;
    if (accs[t.id]) o.acc = accs[t.id];
    if (meta.has(t.groupId)) o.g = meta.get(t.groupId);
    return o;
  });
}

// Backup files are untrusted: keep only known fields and safe addresses.
export function cleanImport(data) {
  if (!Array.isArray(data?.groups)) throw new Error('bad file');
  const ID = /^[\w-]{1,40}$/;
  const str = (v, n) => String(v ?? '').slice(0, n);
  const color = c => COLORS.includes(c) ? c : 'blue';
  const accounts = (Array.isArray(data.accounts) ? data.accounts : []).filter(a => ID.test(a?.id))
    .map(a => ({ id: a.id, name: str(a.name, 40) || L('أكاونت', 'Account'), color: color(a.color),
      sites: (Array.isArray(a.sites) ? a.sites : []).map(s => siteOf(str(s, 200))).filter(Boolean) }));
  const known = new Set(accounts.map(a => a.id));
  const groups = data.groups.map(g => ({
    id: crypto.randomUUID(), name: str(g?.name, 120) || L('جروب', 'Group'), color: color(g?.color), pin: g?.pin === true, at: Number(g?.at) || Date.now(),
    tabs: (Array.isArray(g?.tabs) ? g.tabs : []).filter(t => savable(t?.url)).map(t => {
      const o = { url: t.url, title: str(t.title, 500) || t.url };
      if (known.has(t.acc)) o.acc = t.acc;
      if (t.g) o.g = { k: str(t.g.k, 40), title: str(t.g.title, 120), color: color(t.g.color) };
      return o;
    })
  })).filter(g => g.tabs.length);
  return { groups, accounts };
}
