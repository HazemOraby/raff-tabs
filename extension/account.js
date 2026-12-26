import { read, seedUrl } from './lib.js';
import { L, ready, applyDir } from './i18n.js';
await ready;
applyDir();
const q = new URLSearchParams(location.search), id = q.get('acc') ?? q.get('setup');
const h = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const show = (...kids) => document.getElementById('m').replaceChildren(...kids);
const accounts = await read('accounts'), a = accounts.find(a => a.id === id), owner = accounts.find(x => x.id === localStorage.acc);
const fail = text => { chrome.runtime.sendMessage({ do: 'ready', ok: false }); history.replaceState(null, '', 'account.html'); show(h('h1', {}, L('لسه متربطش', 'Not linked yet')), h('p', {}, text)); };

if (!a) show(h('h1', {}, L('الأكاونت ده مش موجود', 'This account doesn\'t exist')), h('p', {}, L('افتح رَفّ واعمل أكاونت جديد.', 'Open Raff and add a new account.')));
else if (q.has('setup')) {
  document.title = L(`اربط ${a.name}`, `Link ${a.name}`);
  localStorage.main = '1';   // containers have their own storage, so they never see this
  const link = h('a', { href: seedUrl(id), className: `target c-${a.color}` }, L(`كليك يمين هنا لربط «${a.name}»`, `Right-click here to link “${a.name}”`));
  link.onclick = e => { e.preventDefault(); link.classList.add('nudge'); setTimeout(() => link.classList.remove('nudge'), 400); };
  const settings = h('button', { className: 'alt' }, L('افتح إعدادات Brave', 'Open Brave settings'));
  settings.onclick = () => chrome.tabs.create({ url: 'chrome://settings/braveContent' });
  show(h('h1', {}, L(`اربط أكاونت «${a.name}»`, `Link the “${a.name}” account`)), h('p', {}, L('مرة واحدة بس لكل أكاونت.', 'You only do this once per account.')),
    h('ol', {},
      h('li', {}, L('لو أول مرة، شغّل ', 'First time? Turn on '), h('b', {}, 'Enable Containers'), L(' من الإعدادات. ', ' in settings. '), settings),
      h('li', {}, L('دوس كليك يمين على الزرار اللي تحت، واختار ', 'Right-click the button below and choose '), h('b', { dir: 'ltr' }, 'Open Link in Container'), '.'),
      h('li', {}, L(`اختار Container مش مستخدمه لأكاونت تاني، زي Work.`, 'Pick a container you haven\'t used for another account, such as Work.'))),
    link);
} else if (localStorage.main) fail(L('الصفحة اتفتحت في تاب عادي. ارجع لصفحة الربط ودوس كليك يمين واختار Open Link in Container.', 'This opened in a normal tab. Go back to the link page, right-click the button and choose Open Link in Container.'));
else if (localStorage.acc && localStorage.acc !== id && owner)
  fail(L(`الـContainer ده مربوط بأكاونت «${owner.name}». ارجع لصفحة الربط واختار Container تاني.`, `This container is already linked to “${owner.name}”. Go back to the link page and pick another one.`));
else if (a.linked && localStorage.acc !== id) fail(L('ده مش الـContainer بتاع الأكاونت ده. اربطه من جديد من صفحة الأكاونتات في رَفّ.', 'This isn\'t this account\'s container. Link it again from Accounts in Raff.'));
else {
  localStorage.acc = id;
  document.title = a.name;
  show(h('div', { className: `face big c-${a.color}` }, [...a.name][0]), h('h1', {}, L(`«${a.name}» جاهز`, `“${a.name}” is ready`)), h('p', {}, L('رَفّ بيستخدم التاب ده عشان يفتح بالأكاونت. هيستخبى لوحده.', 'Raff uses this tab to open pages with this account. It will tuck itself away.')));
  await chrome.runtime.sendMessage({ do: 'ready', ok: true });
  chrome.runtime.sendMessage({ do: 'linked', acc: id });
}
