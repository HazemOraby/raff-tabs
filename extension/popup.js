import { COLORS, read, mutate, savable, cleanImport, tabAccs, settings, siteOf, backupText, backups, fromDataUrl } from './lib.js';
import { lang, L, ready, onLang, applyDir } from './i18n.js';
await ready;

const $ = id => document.getElementById(id);
const h = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) k.startsWith('aria-') ? e.setAttribute(k, v) : e[k] = v;
  e.append(...kids.flat(Infinity).filter(k => k != null && k !== false));
  return e;
};
// Fixed markup only; nothing from the user goes through innerHTML.
const icon = path => { const s = h('span', { className: 'ico' }); s.innerHTML = `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`; return s; };
const PIN = '<path d="M9 3h6l-1 7 4 4H6l4-4z"/><path d="M12 14v7"/>';
const GEAR = '<path d="M4 7h9M19 7h1M4 17h1M11 17h9"/><circle cx="16" cy="7" r="2.6"/><circle cx="8" cy="17" r="2.6"/>';
const btn = (text, onclick, className = '', title = '') => h('button', { onclick, className, title }, text);
const fav = url => h('img', { alt: '', src: chrome.runtime.getURL(`_favicon/?pageUrl=${encodeURIComponent(url)}&size=32`) });
const count = n => lang === 'en' ? `${n} ${n === 1 ? 'tab' : 'tabs'}` : n === 1 ? 'تاب واحد' : n === 2 ? 'تابين' : `${n} ${n <= 10 ? 'تابات' : 'تاب'}`;
const when = at => new Intl.DateTimeFormat(L('ar-EG', 'en-GB'), { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' }).format(at);
const match = (t, q) => (t.title + ' ' + t.url).toLowerCase().includes(q);

const win = await chrome.windows.getCurrent();
let view = 'groups', expanded = new Set(), renaming = null, off = new Set(), draft = { name: '', color: 'blue' }, accounts = [], accDraft = { name: '', color: 'purple' };

let toastTimer;
function toast(msg, undo) {
  clearTimeout(toastTimer);
  $('toast').replaceChildren(h('span', {}, msg), ...(undo ? [btn(L('رجّعه', 'Undo'), async () => { $('toast').hidden = true; await undo(); })] : []));
  $('toast').hidden = false;
  toastTimer = setTimeout(() => $('toast').hidden = true, undo ? 7000 : 2500);
}
async function run(msg, ok) {
  const r = await chrome.runtime.sendMessage({ windowId: win.id, ...msg });
  if (r?.error) toast(r.error); else if (ok) toast(ok(r));
  await render();
  return r;
}
const edit = async fn => { await mutate('groups', fn); await render(); };
const patch = (id, fn) => edit(gs => gs.map(g => g.id === id ? { ...g, ...fn(g) } : g));

// Account picker shown as a coloured chip.
function accPick(cur, onpick, none = L('عادي', 'Default')) {
  if (!accounts.length) return null;
  const a = accounts.find(a => a.id === cur);
  const s = h('select', { className: `acc ${a ? 'c-' + a.color : 'none'}`, 'aria-label': L('الأكاونت', 'Account'), title: L('افتح بأنهي أكاونت؟', 'Which account should open this?'), onchange: e => onpick(e.target.value || undefined) },
    h('option', { value: '' }, none), accounts.map(x => h('option', { value: x.id }, x.name)));
  s.value = a ? a.id : '';
  return s;
}
const badge = id => { const a = accounts.find(a => a.id === id); return a && h('span', { className: `acc c-${a.color}` }, a.name); };
const tabRow = (t, onRemove, pick, gid) => h('div', { className: 'tab' }, fav(t.url),
  h('button', { className: 'name', title: t.url, onclick: () => run({ do: 'openTab', tab: t, id: gid }) }, t.title),
  pick ?? badge(t.acc),
  onRemove && h('button', { className: 'x', onclick: onRemove, 'aria-label': L('شيل التاب', 'Remove tab') }, '✕'));
const dots = (cur, pick) => h('div', { className: 'dots' }, COLORS.map(c =>
  h('button', { className: `dot c-${c}${c === cur ? ' on' : ''}`, 'aria-label': c, onclick: () => pick(c) })));
const empty = (title, text) => h('div', { className: 'empty' }, h('b', {}, title), text);

/* Drag a group to reorder it, or a tab onto another group to move it. */
let drag = null;
const lower = (e, el) => { const r = el.getBoundingClientRect(); return e.clientY > r.top + r.height / 2; };
const mark = (el, cls) => { document.querySelectorAll('.into,.above,.below').forEach(x => x.classList.remove('into', 'above', 'below')); if (cls) el.classList.add(cls); };
const lift = (el, what) => { el.draggable = true; el.ondragstart = e => { e.stopPropagation(); drag = what; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', ''); }; el.ondragend = () => { drag = null; mark(); }; return el; };
function target(el, g) {
  const ok = () => drag && (drag.tab ? drag.from !== g.id : drag.id !== g.id && !!drag.pin === !!g.pin);
  el.ondragover = e => { if (!ok()) return mark(); e.preventDefault(); mark(el, drag.tab ? 'into' : lower(e, el) ? 'below' : 'above'); };
  el.ondrop = async e => {
    e.preventDefault(); const d = drag, below = lower(e, el); drag = null; mark();
    if (!d) return;
    if (d.tab) return run({ do: 'moveTab', from: d.from, i: d.i, to: g.id }, () => L(`اتنقل لـ «${g.name}»`, `Moved to “${g.name}”`));
    await edit(gs => { const me = gs.find(x => x.id === d.id), rest = gs.filter(x => x.id !== d.id); return rest.toSpliced(rest.findIndex(x => x.id === g.id) + below, 0, me); });
  };
  return el;
}

function groupCard(g, q) {
  const nameHit = q && g.name.toLowerCase().includes(q);
  const tabs = q && !nameHit ? g.tabs.filter(t => match(t, q)) : g.tabs;
  const isOpen = expanded.has(g.id) || (q && !nameHit);
  const toggle = () => { expanded.has(g.id) ? expanded.delete(g.id) : expanded.add(g.id); renaming = null; render(); };
  const save = v => { renaming = null; return run({ do: 'rename', id: g.id, name: v.trim() || g.name, color: g.color }); };
  const old = g.before && JSON.stringify(g.before.map(t => t.url)) !== JSON.stringify(g.tabs.map(t => t.url));
  return target(h('section', { className: `group c-${g.color}` },
    h('div', { className: 'card' },
      h('div', { className: 'row' }, q ? peek(g.name, g.tabs, isOpen, toggle) : lift(peek(g.name, g.tabs, isOpen, toggle), { id: g.id, pin: g.pin }),
        h('button', { className: `pin${g.pin ? ' on' : ''}`, 'aria-pressed': !!g.pin, 'aria-label': L('ثبّته فوق', 'Pin to top'), title: g.pin ? L('شيل التثبيت', 'Unpin') : L('ثبّته فوق', 'Pin to top'), onclick: () => patch(g.id, () => ({ pin: !g.pin })) }, icon(PIN)),
        btn(L('افتح', 'Open'), () => run({ do: 'open', id: g.id }), 'go')),
      isOpen && h('div', { className: 'inner' },
        tabs.map(t => { const i = g.tabs.indexOf(t); return lift(tabRow(t, () => run({ do: 'moveTab', from: g.id, i }),
          accPick(t.acc, acc => run({ do: 'assign', id: g.id, i, acc })), g.id), { tab: true, from: g.id, i }); }),
        accounts.length > 0 && h('div', { className: 'tab whole' }, h('span', { className: 'name dim' }, L('الجروب كله بأكاونت', 'Account for the whole group')),
          accPick(g.tabs.every(t => t.acc === g.tabs[0]?.acc) ? g.tabs[0]?.acc : '', acc => run({ do: 'assign', id: g.id, acc }))),
        renaming === g.id && [
          h('input', { type: 'text', value: g.name, id: 'rename', 'aria-label': L('اسم الجروب', 'Group name'), maxLength: 120,
            onkeydown: e => { if (e.key === 'Enter') save(e.target.value); } }),
          dots(g.color, c => run({ do: 'rename', id: g.id, color: c, name: $('rename').value.trim() || g.name })),
          btn(L('تمام', 'Done'), () => save($('rename').value), 'alt')],
        h('div', { className: 'tools' },
          btn(L('ضيف التاب ده', 'Add this tab'), () => addCurrent(g)),
          !conf.sync && btn(L('حدّث بالمفتوح', 'Update'), () => run({ do: 'refresh', id: g.id }, r => L(`اتحدّث، فيه ${count(r.count)}`, `Updated: ${count(r.count)}`)), '', L('بدّل المحفوظ بالتابات المفتوحة دلوقتي في الجروب', 'Replace the saved tabs with the ones open in this group now')),
          old && btn(L('رجّع اللي قبله', 'Previous tabs'), () => run({ do: 'revert', id: g.id }, () => L('رجعت التابات اللي كانت محفوظة قبل كده', 'The earlier tabs are back')), '', L(`كان فيه ${count(g.before.length)} لما اتفتح`, `It had ${count(g.before.length)} when it was opened`)),
          btn(L('الاسم واللون', 'Name and color'), () => { renaming = g.id; render().then(() => $('rename')?.select()); }),
          btn(L('امسح', 'Delete'), () => remove(g)))))), g);
}
const peek = (name, tabs, open, onclick) => h('button', { className: 'peek grow', onclick, 'aria-expanded': !!open, title: L('شوف التابات', 'Show tabs') },
  h('span', { className: 'title' }, name),
  h('span', { className: 'icons' }, tabs.slice(0, 6).map(t => fav(t.url)), h('span', { className: 'count' }, count(tabs.length))));
async function addCurrent(g) {
  const [t] = await chrome.tabs.query({ active: true, windowId: win.id });
  if (!savable(t?.url)) return toast(L('الصفحة دي مينفعش تتحفظ', 'This page can\'t be saved'));
  const acc = (await tabAccs())[t.id];
  if (g.tabs.some(x => x.url === t.url && x.acc === acc)) return toast(L('موجود في الجروب أصلاً', 'Already in this group'));
  await run({ do: 'addTab', id: g.id, tabId: t.id }, () => L('اتضاف', 'Added'));
}
async function remove(g) {
  let at = 0;
  await edit(gs => { at = gs.findIndex(x => x.id === g.id); return gs.filter(x => x.id !== g.id); });
  toast(L(`«${g.name}» اتمسح`, `“${g.name}” deleted`), () => edit(gs => gs.toSpliced(at, 0, g)));
}

// Sites that always open with this account.
function sites(a, cur) {
  const set = fn => mutate('accounts', as => as.map(x => x.id === a.id ? { ...x, sites: fn(x.sites ?? []) } : x)).then(render);
  const here = savable(cur?.url) && /^https?:/.test(cur.url) ? siteOf(cur.url) : null;
  const add = async text => {
    const s = siteOf(text.trim());
    if (!s) return toast(L('اكتب موقع زي github.com', 'Type a site such as github.com'));
    await mutate('accounts', as => as.map(x => ({ ...x, sites: [...(x.sites ?? []).filter(y => y !== s), ...(x.id === a.id ? [s] : [])] })));
    toast(L(`${s} هيفتح دايماً بـ «${a.name}»`, `${s} will always open with “${a.name}”`)); render();
  };
  return h('div', { className: 'inner sites' }, h('div', { className: 'dim' }, L('مواقع تفتح دايماً بيه', 'Sites that always use it')),
    h('div', { className: 'chips' }, (a.sites ?? []).map(s => h('span', { className: 'chip', dir: 'ltr' }, s, h('button', { 'aria-label': L(`شيل ${s}`, `Remove ${s}`), onclick: () => set(ss => ss.filter(x => x !== s)) }, '✕'))),
      here && !a.sites?.includes(here) && btn(`+ ${here}`, () => add(here), 'chip plus'),
      h('input', { type: 'text', className: 'site', dir: 'ltr', placeholder: 'example.com', 'aria-label': L('ضيف موقع', 'Add a site'), onkeydown: e => { if (e.key === 'Enter' && e.target.value.trim()) add(e.target.value); } })));
}

const views = {
  async groups(q) {
    const all = (await read('groups')).toSorted((a, b) => !!b.pin - !!a.pin);
    const autos = all.length ? [] : await backups();
    const list = q ? all.filter(g => g.name.toLowerCase().includes(q) || g.tabs.some(t => match(t, q))) : all;
    const body = list.length ? list.map(g => groupCard(g, q))
      : q ? [empty(L('مفيش نتيجة', 'No results'), L('جرّب كلمة تانية', 'Try another word'))]
      : autos.length ? [empty(L('لقينا جروباتك القديمة', 'We found your earlier groups'), L(`فيه نسخة تلقائية من يوم ${autos[0].title}.`, `There is an automatic backup from ${autos[0].title}.`)),
        h('div', { className: 'mid' }, btn(L('رجّعها', 'Restore it'), () => bringBack(() => fromDataUrl(autos[0].url)), 'go'))]
      : [empty(L('الرف لسه فاضي', 'Your shelf is empty'), L('احفظ التابات المفتوحة، وهتلاقيها هنا كل مرة تفتح البراوزر.', 'Save your open tabs and they\'ll be here every time you open the browser.'))];
    return [body, [h('div', { className: 'row' },
      btn(L('احفظ التابات المفتوحة', 'Save open tabs'), () => go('open'), 'go grow'))]];
  },
  async open(q) {
    if (win.incognito) return [[empty(L('شباك خاص', 'Private window'), L('تابات الشباك الخاص مش بتتحفظ.', 'Tabs in private windows are not saved.'))], []];
    const tabs = (await chrome.tabs.query({ windowId: win.id })).filter(t => savable(t.url));
    if (!tabs.length) return [[empty(L('مفيش حاجة تتحفظ', 'Nothing to save'), L('افتح شوية صفحات وارجع هنا.', 'Open a few pages and come back.'))], []];
    const picked = tabs.filter(t => !off.has(t.id)), accs = await tabAccs();
    const save = close => run({ do: 'save', ids: picked.map(t => t.id), name: $('name').value.trim(), color: draft.color, close },
      r => L(`اتحفظ ${count(r.count)}`, `Saved ${count(r.count)}`)).then(r => { if (!r?.error) { off.clear(); draft.name = ''; go('groups'); } });
    const head = h('div', { className: 'row', style: 'margin-bottom:6px;flex-wrap:wrap' },
      btn(L('رتّب بالموقع', 'Group by site'), () => run({ do: 'bySite' }, r => r.count ? L(`اتعمل ${r.count} جروب`, `${r.count} ${r.count === 1 ? 'group' : 'groups'} made`) : L('مفيش مواقع متكررة', 'No repeated sites')), 'alt'),
      btn(L('اقفل المكرر', 'Close duplicates'), () => run({ do: 'dedupe' }, r => r.count ? L(`اتقفل ${count(r.count)}`, `Closed ${count(r.count)}`) : L('مفيش مكرر', 'No duplicates')), 'alt'),
      btn(L('وفّر رام', 'Free up RAM'), () => run({ do: 'sleep' }, r => r.count ? L(`${count(r.count)} في وضع النوم`, `${count(r.count)} put to sleep`) : L('كله نايم أصلاً', 'Everything is asleep already')), 'alt', L('نيّم التابات اللي مش بتستخدمها، وهتصحى لما تدوس عليها', 'Put unused tabs to sleep. They wake when you click them')));
    const all = h('label', { className: 'tab' }, h('input', { type: 'checkbox', checked: !off.size, onchange: e => { off = new Set(e.target.checked ? [] : tabs.map(t => t.id)); render(); } }), h('span', { className: 'name dim' }, L('اختار الكل', 'Select all')));
    const rows = tabs.filter(t => !q || match(t, q)).map(t => h('label', { className: 'tab', title: t.url },
      h('input', { type: 'checkbox', checked: !off.has(t.id), onchange: e => { e.target.checked ? off.delete(t.id) : off.add(t.id); render(); } }), fav(t.url), h('span', { className: 'name' }, t.title),
      accPick(accs[t.id], acc => run({ do: 'switch', tabId: t.id, acc }))));
    return [[head, all, ...rows], [
      h('input', { type: 'text', id: 'name', placeholder: L('اسم الجروب', 'Group name'), 'aria-label': L('اسم الجروب', 'Group name'), maxLength: 120, value: draft.name, oninput: e => draft.name = e.target.value, onkeydown: e => { if (e.key === 'Enter' && picked.length) save(false); } }),
      dots(draft.color, c => { draft.color = c; render(); }),
      h('div', { className: 'row' },
        h('button', { className: 'go grow', disabled: !picked.length, onclick: () => save(false) }, L(`احفظ ${count(picked.length)}`, `Save ${count(picked.length)}`)),
        h('button', { className: 'alt', disabled: !picked.length, onclick: () => save(true) }, L('احفظ واقفلهم', 'Save and close')))]];
  },
  async accounts() {
    const add = async () => {
      const name = accDraft.name.trim();
      if (!name) return $('acc-name').focus();
      const a = { id: crypto.randomUUID(), name, color: accDraft.color };
      await mutate('accounts', as => [...as, a]);
      accDraft = { name: '', color: COLORS[(COLORS.indexOf(a.color) + 1) % COLORS.length] };
      chrome.tabs.create({ url: `account.html?setup=${a.id}` });
    };
    const [cur] = await chrome.tabs.query({ active: true, windowId: win.id });
    const list = accounts.map(a => h('section', { className: `group c-${a.color}` }, h('div', { className: 'card who' }, h('div', { className: 'row' },
      h('span', { className: 'face' }, [...a.name][0]),
      h('div', { className: 'grow' }, h('div', { className: 'title' }, a.name), !a.linked && h('div', { className: 'count' }, L('لسه متربطش', 'Not linked yet'))),
      a.linked ? savable(cur?.url) && btn(L('افتح الصفحة دي بيه', 'Open this page'), () => run({ do: 'switch', tabId: cur.id, acc: a.id, keep: true }), 'go')
        : btn(L('اربطه', 'Link'), () => chrome.tabs.create({ url: `account.html?setup=${a.id}` }), 'go'),
      h('button', { className: 'kill', 'aria-label': L(`امسح أكاونت ${a.name}`, `Delete account ${a.name}`), title: L('امسح', 'Delete'), onclick: e => {
        if (e.target.dataset.sure) return run({ do: 'dropAccount', id: a.id }, () => L(`أكاونت «${a.name}» اتمسح`, `Account “${a.name}” deleted`));
        e.target.dataset.sure = 1; e.target.textContent = L('متأكد؟', 'Sure?'); } }, '✕')), sites(a, cur))));
    return [list.length ? list : [empty(L('كذا أكاونت في نفس الشباك', 'Several accounts, one window'), L('اعمل أكاونت للشغل وواحد شخصي مثلاً، وحدد كل تاب يفتح بأنهي واحد.', 'Add one for work and one personal, then choose which one each tab opens with.'))], [
      h('input', { type: 'text', id: 'acc-name', placeholder: L('اسم الأكاونت، زي: شغل', 'Account name, such as Work'), 'aria-label': L('اسم الأكاونت', 'Account name'), maxLength: 40, value: accDraft.name, oninput: e => accDraft.name = e.target.value, onkeydown: e => { if (e.key === 'Enter') add(); } }),
      h('div', { className: 'row' }, h('div', { className: 'grow' }, dots(accDraft.color, c => { accDraft.color = c; render(); })), btn(L('ضيفه', 'Add'), add, 'go'))]];
  },
  async settings() {
    const last = await read('lastBackup', {}), autos = await backups();
    const flip = (key, title, text) => h('label', { className: 'opt' }, h('div', { className: 'grow' }, h('b', {}, title), h('div', { className: 'dim' }, text)),
      h('input', { type: 'checkbox', className: 'switch', checked: conf[key], onchange: async e => { const on = e.target.checked; await mutate('settings', s => ({ ...s, [key]: on })); render(); } }));
    return [[
      flip('sync', L('الجروب يحفظ نفسه', 'Groups save themselves'), L('أي تاب تزوّده أو تقفله في جروب مفتوح بيتحفظ لوحده.', 'Tabs you add or close in an open group are saved for you.')),
      flip('backup', L('نسخة احتياطية تلقائية', 'Automatic backup'), last.at ? L(`آخر نسخة: ${when(last.at)}`, `Last one: ${when(last.at)}`) : L('بتتحفظ في الـBookmarks، وبتفضل حتى لو الإكستنشن اتمسحت.', 'Kept in your bookmarks, so it survives removing the extension.')),
      autos.length > 0 && h('div', { className: 'opt' }, h('div', { className: 'grow' }, h('b', {}, L('ارجع لنسخة تلقائية', 'Go back to an automatic backup')), h('div', { className: 'dim' }, L('بترجع الجروبات الناقصة بس.', 'Only brings back what is missing.'))),
        h('select', { id: 'which', className: 'acc none', 'aria-label': L('اليوم', 'Day') }, autos.map((b, i) => h('option', { value: i }, b.title))),
        btn(L('رجّع', 'Restore'), () => bringBack(() => fromDataUrl(autos[$('which').value].url)), 'alt')),
      h('div', { className: 'opt' }, h('div', { className: 'grow' }, h('b', {}, L('ملف النسخة', 'Backup file')), h('div', { className: 'dim' }, L('نزّلها دلوقتي أو رجّع جروباتك منها.', 'Download one now, or bring groups back.'))),
        btn(L('نزّل', 'Download'), backup, 'alt'), btn(L('استرجع', 'Restore'), () => $('file').click(), 'alt')),
      h('div', { className: 'opt' }, h('div', { className: 'grow' }, h('b', {}, L('افتح أسرع', 'Open things faster')), h('div', { className: 'dim keys' },
        h('kbd', {}, 'r'), L(' ومسافة في شريط العنوان، واسم الجروب', ' then space in the address bar, then a group name'), h('br'),
        h('kbd', {}, 'Alt+Q'), L(' يفتح رَفّ', ' opens Raff'), h('br'), h('kbd', {}, 'Alt+Shift+S'), L(' يحفظ الشباك كله', ' saves the whole window')))),
      h('div', { className: 'dim ver' }, `Raff ${chrome.runtime.getManifest().version}`)], []];
  },
  async recent(q) {
    const list = (await read('recent')).filter(r => !q || r.tabs.some(t => match(t, q)));
    if (!list.length) return [[empty(L('مفيش حاجة هنا', 'Nothing here'), L('أي شباك يتقفل، حتى لو نسيت تحفظه، هتلاقي نسخته هنا.', 'Any window you close shows up here, even if you forgot to save it.'))], []];
    return [list.map(r => h('section', { className: 'group c-grey' },
      h('div', { className: 'card' }, h('div', { className: 'row' },
        peek(when(r.at), r.tabs, expanded.has(r.id), () => { expanded.has(r.id) ? expanded.delete(r.id) : expanded.add(r.id); render(); }),
        btn(L('رجّعهم', 'Reopen'), () => run({ do: 'restore', id: r.id }), 'go')),
        (expanded.has(r.id) || q) && h('div', { className: 'inner' }, r.tabs.filter(t => !q || match(t, q)).map(t => tabRow(t)))))),
      [h('span', { className: 'dim' }, L('بيتحفظ لوحده. آخر 20 شباك اتقفلوا.', 'Saved automatically. Your last 20 closed windows.'))]];
  }
};
let turn = 0, conf = {};
async function render() {
  const mine = ++turn;
  accounts = await read('accounts'); conf = await settings();
  const [body, foot] = await views[view]($('q').value.trim().toLowerCase());
  if (mine !== turn) return;
  const y = $('main').scrollTop;
  $('main').replaceChildren(...body); $('main').scrollTop = y;
  $('foot').replaceChildren(...foot); $('foot').hidden = !foot.length;
  for (const b of document.querySelectorAll('nav button')) b.classList.toggle('on', b.dataset.view === view);
  $('gear').classList.toggle('on', view === 'settings');
}
function go(v) { view = v; $('main').scrollTop = 0; return render(); }

async function backup() {
  const groups = await read('groups');
  if (!groups.length) return toast(L('مفيش جروبات لسه', 'No groups yet'));
  const a = h('a', { href: URL.createObjectURL(new Blob([await backupText()], { type: 'application/json' })), download: `raff-backup-${new Date().toISOString().slice(0, 10)}.json` });
  a.click();
}
async function bringBack(getText) {
  try {
    const { groups: inc, accounts: accs } = cleanImport(JSON.parse(await getText()));
    const key = g => g.name + '\n' + g.tabs.map(t => t.url).join('\n');
    let n = 0;
    await mutate('accounts', as => [...as, ...accs.filter(a => !as.some(b => b.id === a.id))]);
    await edit(gs => { const have = new Set(gs.map(key)); const add = inc.filter(g => !have.has(key(g))); n = add.length; return [...gs, ...add]; });
    toast(n ? L(`رجع ${n} جروب`, `${n} ${n === 1 ? 'group' : 'groups'} restored`) : L('كلهم موجودين أصلاً', 'You already have all of these'));
  } catch { toast(L('الملف ده مش نسخة احتياطية من رَفّ', 'This file isn\'t a Raff backup')); }
}
$('file').onchange = async e => { await bringBack(() => e.target.files[0].text()); e.target.value = ''; };
for (const b of document.querySelectorAll('nav button')) b.onclick = () => go(b.dataset.view);
$('q').oninput = render;
function localize() {
  applyDir();
  document.title = L('رَفّ', 'Raff');
  const names = L(['الجروبات', 'المفتوح', 'الأكاونتات', 'اتقفل'], ['Groups', 'Open', 'Accounts', 'Closed']);
  document.querySelectorAll('nav button').forEach((b, i) => b.textContent = names[i]);
  $('q').placeholder = L('دوّر في كل تاباتك', 'Search all your tabs'); $('q').setAttribute('aria-label', L('دوّر في كل تاباتك', 'Search all your tabs'));
  $('lang').textContent = lang === 'ar' ? 'EN' : 'ع';
  $('lang').title = lang === 'ar' ? 'Switch to English' : 'حوّل للعربي';
  $('lang').setAttribute('aria-label', $('lang').title);
  $('gear').title = L('الإعدادات', 'Settings'); $('gear').setAttribute('aria-label', $('gear').title);
}
$('gear').append(icon(GEAR));
$('gear').onclick = () => go(view === 'settings' ? 'groups' : 'settings');
$('lang').onclick = () => chrome.storage.local.set({ lang: lang === 'ar' ? 'en' : 'ar' });
onLang(() => { localize(); $('toast').hidden = true; render(); });
// Keep the list fresh while an open group saves itself.
chrome.storage.onChanged.addListener((c, area) => { if (area === 'local' && c.groups && view === 'groups' && !renaming && !drag && document.activeElement?.tagName !== 'SELECT') render(); });
let soon;
chrome.tabs.onUpdated.addListener((_, c) => {
  if (view !== 'open' || !(c.url || c.title)) return;
  clearTimeout(soon);
  soon = setTimeout(() => { if (!/^(INPUT|SELECT)$/.test(document.activeElement?.tagName) || document.activeElement === $('q')) render(); }, 200);
});
localize();
render();
