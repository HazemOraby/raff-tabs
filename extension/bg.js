import { COLORS, read, locked, mutate, pack, autoName, savable, tabAccs, seedUrl, settings, ruleFor, backupText, BACKUPS, backupFolder, backups, toDataUrl } from './lib.js';
import { L, ready, onLang } from './i18n.js';

/* ---------- automatic safety copy ---------- */
const RECENT_MAX = 20;
const sig = tabs => tabs.map(t => t.url + (t.acc ?? '')).join('\n');
function addRecent(recent, tabs) {
  if (!tabs?.length || recent.some(r => sig(r.tabs) === sig(tabs))) return recent;
  return [{ id: crypto.randomUUID(), at: Date.now(), tabs }, ...recent].slice(0, RECENT_MAX);
}
// Call inside the lock. storage.session is empty only on the first run after the
// browser starts, so whatever is still in "live" belongs to the previous session.
async function boot() {
  if ((await chrome.storage.session.get('booted')).booted) return;
  const live = await read('live', {});
  let recent = await read('recent');
  for (const tabs of Object.values(live)) recent = addRecent(recent, tabs);
  await chrome.storage.local.set({ live: {}, recent });
  await chrome.storage.session.set({ booted: Date.now(), prev: Object.values(live).flat().filter(t => t.acc) });
  setTimeout(reviveSeeds, 1500);
}
// The browser may restore its own tabs after a restart; relabel them from the last snapshot.
async function relabel(windows) {
  const { booted, prev } = await chrome.storage.session.get(['booted', 'prev']);
  if (!prev?.length || Date.now() - booted > 20000) return;
  const accs = await tabAccs();
  for (const t of windows.flatMap(w => w.tabs)) {
    if (accs[t.id]) continue;
    const i = prev.findIndex(p => p.url === t.url);
    if (i > -1) await setAcc(t.id, prev.splice(i, 1)[0].acc);
  }
  await chrome.storage.session.set({ prev });
}
const snapshot = () => locked(async () => {
  await boot();
  const live = await read('live', {});
  const windows = await chrome.windows.getAll({ populate: true, windowTypes: ['normal'] });
  await relabel(windows);
  for (const w of windows) {
    if (w.incognito) continue;
    const tabs = await pack(w.tabs);
    if (tabs.length) live[w.id] = tabs; else delete live[w.id];
  }
  await chrome.storage.local.set({ live });
});
let timer;
const touch = () => { clearTimeout(timer); timer = setTimeout(snapshot, 500); syncSoon(); };

chrome.runtime.onStartup.addListener(touch);
chrome.runtime.onInstalled.addListener(touch);
chrome.tabs.onCreated.addListener(touch);
chrome.tabs.onMoved.addListener(touch);
chrome.tabs.onAttached.addListener(touch);
chrome.tabs.onUpdated.addListener((_, c, tab) => { if (c.url) enforce(tab).catch(() => {}); if (c.url || c.title || c.pinned !== undefined || c.groupId !== undefined) touch(); });
chrome.tabs.onRemoved.addListener(async (id, i) => {
  reports.delete(id);
  setAcc(id, null);
  if (i.isWindowClosing) return;
  touch();
  // Never let hidden account tabs keep an otherwise empty window alive.
  const rest = await chrome.tabs.query({ windowId: i.windowId }).catch(() => []);
  if (rest.length && rest.every(isSeed)) await chrome.tabs.remove(rest.map(t => t.id)).catch(() => {});
});
chrome.tabs.onReplaced.addListener(async (now, old) => { const a = (await tabAccs())[old]; if (a) { await setAcc(now, a); await setAcc(old, null); } });
chrome.tabs.onCreated.addListener(async t => {   // links opened from an account tab stay in that account
  const u = t.pendingUrl || t.url;
  if (!t.openerTabId || !/^https?:/.test(u)) return;
  const a = (await tabAccs())[t.openerTabId];
  if (a) await setAcc(t.id, a);
});
chrome.tabGroups.onUpdated.addListener(touch);
chrome.windows.onRemoved.addListener(id => locked(async () => {
  await boot();
  const live = await read('live', {});
  if (!live[id]) return;
  const recent = addRecent(await read('recent'), live[id]);
  delete live[id];
  await chrome.storage.local.set({ live, recent });
}));

/* ---------- accounts (Brave containers) ----------
   Extensions cannot pick a container, but a duplicated tab stays in the container of
   the original. So each account keeps one sleeping "seed" tab, and every tab for that
   account starts as a copy of it. */
const isSeed = t => (t.url || t.pendingUrl || '').startsWith(chrome.runtime.getURL('account.html?acc='));
const setAcc = (tabId, acc) => navigator.locks.request('accs', async () => {
  const accs = await tabAccs();
  if (acc) accs[tabId] = acc; else if (tabId in accs) delete accs[tabId]; else return;
  await chrome.storage.session.set({ accs });
});
// An account page reports from the inside whether it is in the right container.
// Nothing is opened for an account until its copy has said yes.
const reports = new Map(), waiting = new Map();
function report(tabId, ok) {
  if (waiting.has(tabId)) { waiting.get(tabId)(ok); waiting.delete(tabId); } else reports.set(tabId, ok);
}
function verified(tabId) {
  if (reports.has(tabId)) { const ok = reports.get(tabId); reports.delete(tabId); return ok; }
  return new Promise(res => { waiting.set(tabId, res); setTimeout(() => { if (waiting.delete(tabId)) res(false); }, 8000); });
}
const seedTitle = () => L('أكاونتات', 'Accounts');
onLang(async () => {
  const { seedGroup } = await chrome.storage.session.get('seedGroup');
  if (seedGroup) await chrome.tabGroups.update(seedGroup, { title: seedTitle() }).catch(() => {});
});
async function tuck(tab) {
  const { seedGroup } = await chrome.storage.session.get('seedGroup');
  const g = seedGroup && await chrome.tabGroups.get(seedGroup).catch(() => null);
  let gid;
  if (g) gid = await chrome.tabs.group({ groupId: g.id, tabIds: [tab.id] });
  else {
    gid = await chrome.tabs.group({ tabIds: [tab.id], createProperties: { windowId: tab.windowId } });
    await chrome.storage.session.set({ seedGroup: gid });
  }
  await chrome.tabGroups.update(gid, { title: seedTitle(), color: 'grey', collapsed: true });
  await chrome.tabGroups.move(gid, { index: -1 }).catch(() => {});
  await chrome.tabs.discard(tab.id).catch(() => {});
}
async function findSeed(acc) {
  const url = seedUrl(acc);
  const open = (await chrome.tabs.query({})).find(t => (t.url || t.pendingUrl) === url);
  if (open) return open;
  const closed = (await chrome.sessions.getRecentlyClosed()).flatMap(s => s.tab ? [s.tab] : s.window.tabs).find(t => t.url === url);
  if (!closed) return null;
  const [was] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  const r = await chrome.sessions.restore(closed.sessionId).catch(() => null);
  const tab = r?.tab ?? r?.window?.tabs.find(t => t.url === url);
  if (!tab) return null;
  if (was && was.windowId !== tab.windowId) await chrome.tabs.move(tab.id, { windowId: was.windowId, index: -1 }).catch(() => {});
  if (was) await chrome.tabs.update(was.id, { active: true }).catch(() => {});
  if (!await verified(tab.id)) { await chrome.tabs.remove(tab.id).catch(() => {}); return null; }
  const now = await chrome.tabs.get(tab.id);
  await tuck(now);
  return (await chrome.tabs.query({})).find(t => (t.url || t.pendingUrl) === url) ?? now;
}
// One at a time, so two callers never restore the same seed twice.
const seedTab = acc => navigator.locks.request('seeds', () => findSeed(acc));
async function reviveSeeds() { await ready; for (const a of await read('accounts')) await seedTab(a.id).catch(() => {}); }
const unlink = id => mutate('accounts', as => as.map(({ linked, ...a }) => a.id === id ? a : linked ? { ...a, linked } : a));
async function openIn(acc, url, windowId) {
  const seed = await seedTab(acc);
  const copy = await chrome.tabs.duplicate(seed.id);
  if (copy.groupId > -1) await chrome.tabs.ungroup(copy.id);
  await chrome.tabs.move(copy.id, { windowId, index: -1 });
  if (!await verified(copy.id)) {
    await chrome.tabs.remove([copy.id, seed.id]).catch(() => {});
    await unlink(acc);
    throw new Error(L('الأكاونت محتاج يتربط من جديد من صفحة الأكاونتات', 'This account needs linking again from Accounts'));
  }
  await setAcc(copy.id, acc);
  await chrome.tabs.update(copy.id, { url });
  const { seedGroup } = await chrome.storage.session.get('seedGroup');
  if (seedGroup) await chrome.tabGroups.update(seedGroup, { collapsed: true }).catch(() => {});
  return copy;
}
// Refuse to open anything rather than open it under the wrong account.
async function needLink(accs, windowId) {
  const all = await read('accounts');
  for (const id of new Set(accs.filter(Boolean))) {
    const a = all.find(a => a.id === id);
    if (a && !await seedTab(id)) {
      await unlink(id);
      await chrome.tabs.create({ windowId, url: `account.html?setup=${id}` });
      return { error: L(`أكاونت «${a.name}» محتاج يتربط الأول`, `Link the “${a.name}” account first`) };
    }
  }
}

/* ---------- site rules ---------- */
const moving = new Set();
async function enforce({ id, url, incognito, windowId }) {
  if (incognito || moving.has(id)) return;
  const a = ruleFor(url, await read('accounts'));
  if (!a) return;
  moving.add(id);
  try {
    await ready;
    await locked(async () => { await boot(); await relabel(await chrome.windows.getAll({ populate: true, windowTypes: ['normal'] })); });
    const { free = [] } = await chrome.storage.session.get('free');   // tabs the user set back to Default
    if ((await tabAccs())[id] || free.includes(id)) return;
    if ((await chrome.windows.get(windowId)).type !== 'normal') return;   // sign-in popups
    if (!a.linked || !await seedTab(a.id)) return badge('!');
    await actions.switch({ tabId: id, acc: a.id });
  } finally { moving.delete(id); }
}

/* ---------- groups that save themselves ----------
   "links" ties a saved group to its open Chrome tab groups. While they are open the saved
   copy follows them. An emptied or closed group never changes the saved copy. */
const SETTLE = 20000;   // after a start the browser may still be bringing tabs back
let syncTimer, busy = 0;
function syncSoon(ms = 1200) { clearTimeout(syncTimer); syncTimer = setTimeout(() => sync().catch(() => {}), ms); }
const shape = tabs => tabs.map(t => t.url + ' ' + (t.acc ?? '') + ' ' + (t.g?.title ?? '')).join('\n');
const clean = (tabs, name) => tabs.map(({ pinned, g, ...t }) => g && g.title !== name ? { ...t, g } : t);
async function sync() {
  if (!(await settings()).sync) return;
  const { booted, relinked } = await chrome.storage.session.get(['booted', 'relinked']);
  if (!booted) return;
  const wait = booted + SETTLE - Date.now();
  if (wait > 0 || busy) return syncSoon(Math.max(wait, 0) + 1200);
  if (!relinked) await relink();
  for (const id of Object.keys(await links())) {
    const tabs = await linkedTabs(id);
    if (!tabs.length) { await setLink(id, null); continue; }
    if (tabs.some(t => isSeed(t) || (!savable(t.url) && t.pendingUrl))) { syncSoon(2000); continue; }
    const now = await pack(tabs);
    const g = (await read('groups')).find(g => g.id === id);
    if (!g || !now.length || shape(clean(now, g.name)) === shape(g.tabs)) continue;
    await mutate('groups', gs => gs.map(g => g.id === id ? { ...g, tabs: clean(now, g.name) } : g));
  }
}
// After a restart Chrome's group ids change, so recognise restored groups by their pages.
async function relink() {
  const l = await links(), taken = new Set(Object.values(l).flat());
  const { seedGroup } = await chrome.storage.session.get('seedGroup');
  const open = [];
  for (const g of await chrome.tabGroups.query({})) if (!taken.has(g.id) && g.id !== seedGroup)
    open.push({ id: g.id, urls: new Set((await chrome.tabs.query({ groupId: g.id })).map(t => t.url || t.pendingUrl)) });
  for (const g of await read('groups')) {
    if (l[g.id] || g.tabs.some(t => t.g)) continue;
    const urls = new Set(g.tabs.map(t => t.url));
    const score = o => [...urls].filter(u => o.urls.has(u)).length / Math.max(urls.size, o.urls.size);
    const best = open.filter(o => score(o) >= 0.6).sort((a, b) => score(b) - score(a))[0];
    if (best) { await setLink(g.id, [best.id]); open.splice(open.indexOf(best), 1); }
  }
  await chrome.storage.session.set({ relinked: true });
}
const sameTab = (a, b) => a.url === b.url && (a.acc ?? '') === (b.acc ?? '');
async function liveTab(id, t) {
  const accs = await tabAccs();
  return (await linkedTabs(id)).find(x => sameTab({ url: x.url || x.pendingUrl, acc: accs[x.id] }, t));
}

/* ---------- automatic backup ----------
   One bookmark per day in a "Raff backups" folder, holding the whole backup as text.
   Bookmarks outlive the extension and, unlike downloads, never open a save dialog. */
let backupTimer;
chrome.storage.onChanged.addListener((c, area) => {
  if (area !== 'local' || !(c.groups || c.accounts || c.settings)) return;
  clearTimeout(backupTimer); backupTimer = setTimeout(() => autoBackup().catch(() => {}), 4000);
});
const autoBackup = () => navigator.locks.request('backup', async () => {
  if (!(await settings()).backup || !(await read('groups')).length) return;
  const day = new Date().toLocaleDateString('sv'), last = await read('lastBackup', {});
  const url = toDataUrl(await backupText());
  const folder = await backupFolder() ?? await chrome.bookmarks.create({ title: BACKUPS });
  // Only ever rewrite an entry this installation made today, so a reinstall cannot spoil an old one.
  const mine = last.day === day && (await chrome.bookmarks.get(last.id).catch(() => []))[0];
  const entry = mine && mine.parentId === folder.id ? await chrome.bookmarks.update(mine.id, { url })
    : await chrome.bookmarks.create({ parentId: folder.id, index: 0, title: day, url });
  await chrome.storage.local.set({ lastBackup: { day, id: entry.id, at: Date.now() } });
  for (const old of (await backups()).slice(10)) await chrome.bookmarks.remove(old.id).catch(() => {});
});
chrome.runtime.onStartup.addListener(() => setTimeout(() => autoBackup().catch(() => {}), 8000));

/* ---------- opening ---------- */
// Background tabs load just enough to get a title, then sleep until clicked.
function sleepWhenNamed(id) {
  let done = false;
  const finish = async () => {
    const tab = await chrome.tabs.get(id).catch(() => null);
    if (done || (tab && isSeed(tab))) return;   // still the account copy, real page not here yet
    done = true; chrome.tabs.onUpdated.removeListener(on); clearTimeout(t);
    if (tab && !tab.active) await chrome.tabs.discard(id).catch(() => {});
  };
  const on = (tid, c) => { if (tid === id && (c.title || c.status === 'complete')) finish(); };
  const t = setTimeout(finish, 12000);
  chrome.tabs.onUpdated.addListener(on);
  // Fast pages can finish before we start listening.
  chrome.tabs.get(id).then(tab => { if (tab.status === 'complete') finish(); }).catch(() => {});
}
const ruleOf = (url, accounts) => { const a = ruleFor(url, accounts); return a?.linked ? a.id : undefined; };
async function openTabs(tabs, windowId, wrap) {
  let failed;
  const made = [], accounts = await read('accounts'), known = new Set(accounts.map(a => a.id));
  for (const saved of tabs.filter(t => savable(t.url))) {
    const t = known.has(saved.acc) ? saved : { ...saved, acc: ruleOf(saved.url, accounts) };
    try {
      const tab = known.has(t.acc) ? await openIn(t.acc, t.url, windowId) : await chrome.tabs.create({ windowId, url: t.url, active: false, pinned: !wrap && !!t.pinned });
      made.push({ id: tab.id, t });
    } catch (e) { if (t.acc) failed = e.message; }
  }
  if (!made.length) return { made, failed, groupIds: [] };
  const sets = new Map();
  for (const m of made) {
    const g = m.t.g || wrap;
    if (!g || (!wrap && m.t.pinned)) continue;
    const k = m.t.g ? 'g' + m.t.g.k : 'wrap';
    if (!sets.has(k)) sets.set(k, { g, ids: [] });
    sets.get(k).ids.push(m.id);
  }
  const groupIds = [];
  for (const { g, ids } of sets.values()) {
    const gid = await chrome.tabs.group({ tabIds: ids, createProperties: { windowId } });
    await chrome.tabGroups.update(gid, { title: g.title, color: g.color });
    groupIds.push(gid);
  }
  await chrome.tabs.update(made[0].id, { active: true });
  made.slice(1).forEach(m => sleepWhenNamed(m.id));
  return { made, failed, groupIds };
}
const links = async () => (await chrome.storage.session.get('links')).links ?? {};
async function setLink(id, groupIds) {
  await navigator.locks.request('links', async () => {
    const l = await links();
    if (groupIds?.length) l[id] = groupIds; else delete l[id];
    await chrome.storage.session.set({ links: l });
  });
}
// Remember what the group looked like when it was opened, so it can be put back.
const remember = id => mutate('groups', gs => gs.map(g => g.id === id ? { ...g, before: g.tabs } : g));
async function linkedTabs(id) {
  const out = [];
  for (const groupId of (await links())[id] ?? []) out.push(...await chrome.tabs.query({ groupId }).catch(() => []));
  return out;
}

async function closeTabs(ids, windowId) {
  const all = await chrome.tabs.query({ windowId });
  if (all.every(t => ids.includes(t.id) || isSeed(t))) await chrome.tabs.create({ windowId });
  await chrome.tabs.remove(ids);
}

const actions = {
  async save({ ids, name, color, close }) {
    const tabs = (await Promise.all(ids.map(id => chrome.tabs.get(id).catch(() => null)))).filter(Boolean);
    const packed = (await pack(tabs)).map(({ pinned, ...t }) => t);
    if (!packed.length) return { error: L('مفيش تابات تتحفظ', 'No tabs to save') };
    const group = { id: crypto.randomUUID(), name: name || autoName(), color: COLORS.includes(color) ? color : 'blue', at: Date.now(), tabs: packed };
    await mutate('groups', gs => [group, ...gs]);
    const mine = tabs.filter(t => savable(t.url || t.pendingUrl));   // close only what was really stored
    const windowId = mine[0].windowId;
    if (close) await closeTabs(mine.map(t => t.id), windowId);
    else {
      const loose = mine.filter(t => t.groupId < 0 && !t.pinned).map(t => t.id);
      const gids = new Set(mine.map(t => t.groupId).filter(g => g > -1));
      if (loose.length) {
        const gid = await chrome.tabs.group({ tabIds: loose, createProperties: { windowId } });
        await chrome.tabGroups.update(gid, { title: group.name, color: group.color });
        gids.add(gid);
      }
      await setLink(group.id, [...gids]);
    }
    return { count: packed.length };
  },
  async open({ id, windowId }) {
    const open = await linkedTabs(id);
    if (open.length) {
      await chrome.tabs.update(open[0].id, { active: true });
      await chrome.windows.update(open[0].windowId, { focused: true });
      return {};
    }
    const g = (await read('groups')).find(g => g.id === id);
    if (!g) return {};
    const stop = await needLink(g.tabs.map(t => t.acc), windowId);
    if (stop) return stop;
    const [cur] = await chrome.tabs.query({ active: true, windowId });
    const { made, failed, groupIds } = await openTabs(g.tabs, windowId, { title: g.name, color: g.color });
    // A tab that could not open must not be dropped from the saved group by sync.
    if (!failed && made.length === g.tabs.length) { await remember(id); await setLink(id, groupIds); }
    if (made.length && cur && !savable(cur.url || cur.pendingUrl)) await chrome.tabs.remove(cur.id).catch(() => {});
    return failed ? { error: failed } : {};
  },
  async refresh({ id }) {
    const tabs = (await pack(await linkedTabs(id))).map(({ pinned, ...t }) => t);
    if (!tabs.length) return { error: L('الجروب مش مفتوح دلوقتي', 'This group isn\'t open right now') };
    await mutate('groups', gs => gs.map(g => g.id === id
      ? { ...g, before: g.tabs, tabs: clean(tabs, g.name) } : g));
    return { count: tabs.length };
  },
  // Put back the tabs the group had before; running it again undoes it.
  async revert({ id }) {
    await setLink(id, null);   // the open copy no longer drives the saved one
    await mutate('groups', gs => gs.map(g => g.id === id && g.before ? { ...g, tabs: g.before, before: g.tabs } : g));
    return {};
  },
  // One saved tab: go to it if its group is open, otherwise open it on its own.
  async openTab({ tab, id, windowId }) {
    const live = id && await liveTab(id, tab);
    if (live) {
      await chrome.tabs.update(live.id, { active: true });
      await chrome.windows.update(live.windowId, { focused: true });
      return {};
    }
    const stop = await needLink([tab.acc], windowId);
    if (stop) return stop;
    const { failed } = await openTabs([{ url: tab.url, acc: tab.acc }], windowId, null);
    return failed ? { error: failed } : {};
  },
  async addTab({ id, tabId }) {
    const t = await chrome.tabs.get(tabId), [p] = await pack([t]);
    const gid = (await links())[id]?.[0];
    await mutate('groups', gs => gs.map(g => g.id === id ? { ...g, tabs: [...g.tabs, ...clean([p], g.name).map(({ g: _, ...x }) => x)] } : g));
    if (gid && (await linkedTabs(id)).length) await chrome.tabs.group({ groupId: gid, tabIds: [tabId] });
    return {};
  },
  // to = another group's id, or nothing to just take the tab out.
  async moveTab({ from, i, to, windowId }) {
    const groups = await read('groups'), t = groups.find(g => g.id === from)?.tabs[i];
    if (!t || from === to) return {};
    const live = await liveTab(from, t), { g: _, ...plain } = t;
    const open = to && (await linkedTabs(to)).length ? (await links())[to][0] : null;
    busy++;
    try {
      await mutate('groups', gs => gs.map(g => g.id === from ? { ...g, tabs: g.tabs.filter(x => x !== g.tabs.find(y => sameTab(y, t))) }
        : g.id === to ? { ...g, tabs: [...g.tabs, plain] } : g));
      let id = live?.id;
      if (open && !live) {
        const stop = await needLink([t.acc], windowId);
        const home = (await chrome.tabGroups.get(open)).windowId;
        if (stop) { await setLink(to, null); return stop; }
        id = (t.acc ? await openIn(t.acc, t.url, home) : await chrome.tabs.create({ windowId: home, url: t.url, active: false })).id;
        sleepWhenNamed(id);
      }
      if (id && open) await chrome.tabs.group({ groupId: open, tabIds: [id] });
      else if (live) await chrome.tabs.ungroup(live.id);
    } finally { busy--; syncSoon(); }
    return {};
  },
  // Account for one saved tab (i), or for the whole group.
  async assign({ id, i, acc }) {
    const g = (await read('groups')).find(g => g.id === id);
    const hit = g.tabs.filter((_, j) => i == null || i === j);
    const live = (await Promise.all(hit.map(t => liveTab(id, t)))).filter(Boolean), accs = await tabAccs();
    await mutate('groups', gs => gs.map(g => g.id === id ? { ...g, tabs: g.tabs.map((t, j) => i == null || i === j ? { ...t, acc } : t) } : g));
    for (const t of live) if (accs[t.id] !== acc) { const r = await actions.switch({ tabId: t.id, acc }); if (r.error) return r; }
    return {};
  },
  async rename({ id, name, color }) {
    const old = (await read('groups')).find(g => g.id === id);
    await mutate('groups', gs => gs.map(g => g.id === id ? { ...g, name, color } : g));
    for (const gid of (await links())[id] ?? []) {
      const g = await chrome.tabGroups.get(gid).catch(() => null);
      if (g?.title === old.name) await chrome.tabGroups.update(gid, { title: name, color });
    }
    return {};
  },
  async restore({ id, windowId }) {
    const r = (await read('recent')).find(r => r.id === id);
    if (!r) return {};
    const stop = await needLink(r.tabs.map(t => t.acc), windowId);
    if (stop) return stop;
    const w = await chrome.windows.create({ focused: true });
    const { made } = await openTabs(r.tabs, w.id, null);
    if (made.length) await chrome.tabs.remove(w.tabs[0].id).catch(() => {});
    return {};
  },
  async bySite({ windowId }) {
    const sites = new Map();
    for (const t of await chrome.tabs.query({ windowId, pinned: false, groupId: -1 })) {
      if (!/^https?:/.test(t.url)) continue;
      const host = new URL(t.url).hostname.replace(/^www\./, '');
      sites.set(host, [...(sites.get(host) ?? []), t.id]);
    }
    let count = 0;
    for (const [host, ids] of sites) {
      if (ids.length < 2) continue;
      const gid = await chrome.tabs.group({ tabIds: ids, createProperties: { windowId } });
      await chrome.tabGroups.update(gid, { title: host, color: COLORS[count++ % COLORS.length] });
    }
    return { count };
  },
  async dedupe({ windowId }) {
    const seen = new Set(), extra = [], accs = await tabAccs();
    const tabs = await chrome.tabs.query({ windowId });
    for (const t of tabs.sort((a, b) => (b.active - a.active) || (b.pinned - a.pinned) || a.index - b.index)) {
      if (!savable(t.url)) continue;
      const key = t.url + '\n' + (accs[t.id] ?? '');   // same page in two accounts is not a duplicate
      if (seen.has(key)) { if (!t.pinned) extra.push(t.id); } else seen.add(key);
    }
    if (extra.length) await chrome.tabs.remove(extra);
    return { count: extra.length };
  },
  // Reopen an open tab under another account, in the same place.
  async switch({ tabId, acc, keep }) {
    const t = await chrome.tabs.get(tabId), url = t.url;
    const stop = await needLink([acc], t.windowId);
    if (stop) return stop;
    busy++;
    try { return await actions.swap(t, url, acc, keep); } finally { busy--; syncSoon(); }
  },
  async swap(t, url, acc, keep) {
    const tab = acc ? await openIn(acc, url, t.windowId) : await chrome.tabs.create({ windowId: t.windowId, active: false });
    if (!acc) {   // chosen by hand, so site rules leave this tab alone
      const { free = [] } = await chrome.storage.session.get('free');
      await chrome.storage.session.set({ free: [...free.slice(-200), tab.id] });
      await chrome.tabs.update(tab.id, { url });
    }
    await chrome.tabs.move(tab.id, { index: t.index + 1 }).catch(() => {});
    if (t.groupId > -1) await chrome.tabs.group({ groupId: t.groupId, tabIds: [tab.id] });
    if (keep || t.active) await chrome.tabs.update(tab.id, { active: true });
    else { const [f] = await chrome.tabs.query({ windowId: t.windowId, active: true }); if (f?.id === tab.id) await chrome.tabs.update(t.id, { active: true }); }
    // Close the old tab only once the new one has really left the account copy.
    for (let i = 0; i < 40 && isSeed(await chrome.tabs.get(tab.id)); i++) await new Promise(r => setTimeout(r, 150));
    if (isSeed(await chrome.tabs.get(tab.id))) return { error: L('الصفحة بتفتح ببطء، سيبنا التاب القديم مفتوح', 'The page is slow to open, so the old tab was kept') };
    if (!keep) await chrome.tabs.remove(t.id);
    return {};
  },
  async ready({ ok }, sender) { if (sender.tab) report(sender.tab.id, ok); return {}; },
  // Sent by a seed page once it has checked that it really is inside a container.
  async linked({ acc }, sender) {
    const same = (await chrome.tabs.query({})).filter(t => (t.url || t.pendingUrl) === seedUrl(acc));
    if (!sender.tab || same.some(t => t.id !== sender.tab.id) || !same.length) return { again: true };
    await mutate('accounts', as => as.map(a => a.id === acc ? { ...a, linked: true } : a));
    const setup = await chrome.tabs.query({ url: chrome.runtime.getURL('account.html') + '?setup=' + acc });
    setTimeout(async () => {
      const [other] = (await chrome.tabs.query({ windowId: sender.tab.windowId })).filter(t => !isSeed(t) && !setup.some(s => s.id === t.id)).sort((a, b) => b.lastAccessed - a.lastAccessed);
      if (!sender.tab.active) { /* restored in the background: keep the user's focus */ }
      else if (other) await chrome.tabs.update(other.id, { active: true }); else await chrome.tabs.create({ windowId: sender.tab.windowId });
      await tuck(sender.tab).catch(() => {});
      await chrome.tabs.remove(setup.map(t => t.id)).catch(() => {});
    }, 1600);
    return {};
  },
  async dropAccount({ id }) {
    await mutate('accounts', as => as.filter(a => a.id !== id));
    const strip = ({ acc, ...t }) => acc && acc !== id ? { ...t, acc } : t;
    await mutate('groups', gs => gs.map(g => ({ ...g, tabs: g.tabs.map(strip) })));
    await mutate('recent', rs => rs.map(r => ({ ...r, tabs: r.tabs.map(strip) })));
    for (const [tab, a] of Object.entries(await tabAccs())) if (a === id) await setAcc(+tab, null);
    await chrome.tabs.remove((await chrome.tabs.query({})).filter(t => (t.url || t.pendingUrl) === seedUrl(id)).map(t => t.id)).catch(() => {});
    return {};
  },
  async sleep() {
    // Skips anything playing sound and pinned tabs.
    const tabs = await chrome.tabs.query({ active: false, discarded: false, audible: false, pinned: false });
    const r = await Promise.allSettled(tabs.filter(t => /^https?:/.test(t.url)).map(t => chrome.tabs.discard(t.id)));
    return { count: r.filter(x => x.status === 'fulfilled' && x.value).length };
  }
};
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (!Object.hasOwn(actions, m?.do) || m.do === 'swap') return;
  ready.then(() => actions[m.do](m, sender)).then(reply, e => reply({ error: e.message }));
  return true;
});

async function badge(text, color = '#b3402e') {
  await chrome.action.setBadgeBackgroundColor({ color });
  await chrome.action.setBadgeText({ text });
  setTimeout(() => chrome.action.setBadgeText({ text: '' }), 2500);
}

/* ---------- address bar: r <space> name ---------- */
const xml = s => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`).replace(/[\u0000-\u001f]/g, ' ');
async function find(text) {
  const q = text.trim().toLowerCase(), groups = await read('groups');
  const gs = groups.filter(g => g.name.toLowerCase().includes(q)).sort((a, b) => (b.name.toLowerCase() === q) - (a.name.toLowerCase() === q)).map(g => ({ g }));
  const ts = q ? groups.flatMap(g => g.tabs.filter(t => (t.title + ' ' + t.url).toLowerCase().includes(q)).map(t => ({ g, t }))) : [];
  return [...gs, ...ts].sort((a, b) => (b.t?.url.toLowerCase() === q) - (a.t?.url.toLowerCase() === q));
}
const describe = ({ g, t }) => t ? `${xml(t.title)} <dim>- ${xml(g.name)}</dim>` : `<match>${xml(g.name)}</match> <dim>- ${L('افتح الجروب', 'open group')} (${g.tabs.length})</dim>`;
chrome.omnibox.onInputChanged.addListener(async (text, suggest) => {
  await ready;
  const [first, ...rest] = await find(text);
  chrome.omnibox.setDefaultSuggestion({ description: first ? describe(first) : L('مفيش نتيجة في رَفّ', 'Nothing found in Raff') });
  const seen = new Set();
  suggest(rest.map(r => ({ content: r.t?.url ?? r.g.name, description: describe(r) })).filter(s => !seen.has(s.content) && seen.add(s.content)).slice(0, 7));
});
chrome.omnibox.onInputEntered.addListener(async text => {
  await ready;
  const [r] = await find(text);
  if (!r) return badge('!');
  const { id: windowId } = await chrome.windows.getLastFocused({ windowTypes: ['normal'] });
  const res = await (r.t ? actions.openTab({ tab: r.t, id: r.g.id, windowId }) : actions.open({ id: r.g.id, windowId }));
  if (res.error) badge('!');
});

chrome.commands.onCommand.addListener(async c => {
  if (c !== 'quick-save') return;
  await ready;
  const tabs = await chrome.tabs.query({ lastFocusedWindow: true });
  if (tabs[0]?.incognito) return;
  const packed = (await pack(tabs)).map(({ pinned, ...t }) => t);
  if (packed.length) await mutate('groups', gs => [{ id: crypto.randomUUID(), name: autoName(), color: 'blue', at: Date.now(), tabs: packed }, ...gs]);
  await (packed.length ? badge('✓', '#1f7a5c') : badge('!'));
});
