'use strict';
/* Monthly Grocery Planner. Offline, data stays on the phone (localStorage). */

const CATS = ['Staples and grocery', 'Household and cleaning', 'Fresh produce', 'Medicines and misc'];
const UNITS = ['kg', 'L', 'pack', 'piece'];
const SOURCES = ['Wholesale', 'Supermarket'];
// Bangalore is paused for now. Add it back here to bring the home picker back.
const HOMES = ['Kanjirapally'];
const FRESH = 'Fresh produce';
const STALE_DAYS = 21;
const BUFFER = 1.1;

// name, category index, unit, source, usual pack size
const STARTER = [
  ['Matta rice', 0, 'kg', 'Wholesale', 10], ['Raw rice', 0, 'kg', 'Wholesale', 10],
  ['Toor dal', 0, 'kg', 'Wholesale', 1], ['Green gram', 0, 'kg', 'Wholesale', 1],
  ['Coconut oil', 0, 'L', 'Wholesale', 1], ['Sunflower oil', 0, 'L', 'Wholesale', 1],
  ['Sugar', 0, 'kg', 'Wholesale', 5], ['Tea powder', 0, 'pack', 'Supermarket', 1],
  ['Atta', 0, 'kg', 'Wholesale', 5], ['Rava', 0, 'kg', 'Supermarket', 1],
  ['Salt', 0, 'kg', 'Supermarket', 1], ['Chilli powder', 0, 'pack', 'Supermarket', 1],
  ['Coriander powder', 0, 'pack', 'Supermarket', 1], ['Turmeric', 0, 'pack', 'Supermarket', 1],
  ['Mustard seeds', 0, 'pack', 'Supermarket', 1], ['Detergent powder', 1, 'kg', 'Wholesale', 1],
  ['Dishwash liquid', 1, 'pack', 'Supermarket', 1], ['Bath soap', 1, 'piece', 'Supermarket', 1],
  ['Toothpaste', 1, 'piece', 'Supermarket', 1], ['Onion', 2, 'kg', 'Supermarket', 1],
  ['Potato', 2, 'kg', 'Supermarket', 1], ['Coconut', 2, 'piece', 'Supermarket', 1],
  ['Milk', 2, 'L', 'Supermarket', 1], ['Eggs', 2, 'piece', 'Supermarket', 6]
];

/* ---------- helpers ---------- */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Math.random().toString(36).slice(2, 10);
const todayISO = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
const daysAgo = iso => iso ? Math.round((new Date(todayISO()) - new Date(iso)) / 864e5) : null;
const num = v => (v === '' || v == null || isNaN(+v)) ? null : +v;
const fmt = n => n == null ? '' : String(Math.round(n * 100) / 100);
const label = it => esc(it.name) + (it.nameMl && it.nameMl !== it.name ? ` <span class="sub">${esc(it.nameMl)}</span>` : '');
const thumb = it => it.photo ? `<img class="th" src="${it.photo}" alt="">` : '';
const money = n => n == null ? 'no price' : 'Rs ' + Math.round(n).toLocaleString('en-IN');
const shortDate = iso => iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '';

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), 2200);
}

/* ---------- storage ---------- */
const KEY = 'grocery-planner.v1';
let db = load();
function load() {
  try { const d = JSON.parse(localStorage.getItem(KEY)); if (d && d.homes) return d; } catch (e) { /* ignore */ }
  return { home: null, homes: {} };
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) { toast('Could not save. Storage may be full.'); }
}
/* Ask the browser to keep our data when storage runs low. */
let persisted = null;
async function askPersist() {
  try {
    if (navigator.storage && navigator.storage.persist) {
      persisted = (await navigator.storage.persisted()) || (await navigator.storage.persist());
      if (ui && ui.tab === 'more') render();
    }
  } catch (e) { /* not supported */ }
}
const hasData = () => Object.values(db.homes).some(h => h.trips.length || h.items.some(i => i.qty != null || i.monthly != null));
const backupDays = () => db.lastBackup ? daysAgo(db.lastBackup) : null;
const backupDue = () => hasData() && (backupDays() == null || backupDays() > 30);
function starterItems() {
  return STARTER.map(([name, c, unit, source, pack]) => ({
    id: uid(), name, category: CATS[c], unit, source, pack,
    qty: null, reorder: null, monthly: null, price: null, bought: '', notes: '', brand: '', nameMl: '',
    qtyDate: '', check: null, carry: false
  }));
}
function ensureHome(name) {
  if (!db.homes[name]) db.homes[name] = { items: starterItems(), trips: [], ticked: {} };
  return db.homes[name];
}
const H = () => ensureHome(db.home);

/* ---------- stock logic ---------- */
function freshCheck(it) {
  const c = it.check;
  if (!c || daysAgo(c.date) > STALE_DAYS) return null;
  if (it.bought && c.date < it.bought) return null;
  return c;
}
function projectedQty(it) {
  if (it.qty == null) return null;
  let q = it.qty;
  if (it.monthly > 0 && it.qtyDate) q -= it.monthly * Math.max(0, daysAgo(it.qtyDate)) / 30;
  return Math.max(0, q);
}
function lastTouched(it) {
  return [it.qtyDate, it.check && it.check.date].filter(Boolean).sort().pop() || '';
}
function isStale(it) {
  const t = lastTouched(it);
  return !t || daysAgo(t) > STALE_DAYS;
}
function statusOf(it) {
  const chk = freshCheck(it);
  if (chk && chk.status === 'out') return 'out';
  const cur = projectedQty(it);
  if (chk && chk.status === 'low') return 'low';
  if (cur == null) return chk ? 'ok' : 'unknown';
  if (cur <= 0) return 'out';
  if (it.reorder != null && cur <= it.reorder) return 'low';
  return 'ok';
}
// Returns null when no purchase is needed, else the buy plan for the item.
function plan(it) {
  const chk = freshCheck(it);
  let cur = projectedQty(it), reason = null;
  if (chk && chk.status === 'out') { cur = 0; reason = 'Out'; }
  else if (chk && chk.status === 'low') {
    const cap = it.reorder != null ? it.reorder : (cur != null ? cur : 0);
    cur = cur == null ? cap : Math.min(cur, cap); reason = 'Low';
  } else if (!(chk && chk.status === 'ok') && cur != null) {
    if (cur <= 0) reason = 'Out';
    else if (it.reorder != null && cur <= it.reorder) reason = 'At reorder level';
    else if (it.monthly > 0 && cur / it.monthly * 30 < 30) reason = 'Runs out in about ' + Math.max(1, Math.round(cur / it.monthly * 30)) + ' days';
  }
  if (!reason && it.carry) reason = 'Not bought last time';
  if (!reason) return null;
  const fresh = it.category === FRESH;
  const target = it.monthly > 0 ? (fresh ? it.monthly / 4.3 : it.monthly * BUFFER) : 0;
  const need = Math.max(0, target - (cur || 0));
  const pack = it.pack > 0 ? it.pack : 1;
  const packs = Math.max(1, Math.ceil(need / pack - 1e-9));
  return { it, reason, packs, qty: packs * pack, cost: it.price != null ? packs * it.price : null, fresh };
}
function buildList() {
  const all = H().items.map(plan).filter(Boolean);
  const monthly = all.filter(p => !p.fresh), weekly = all.filter(p => p.fresh);
  return { all, monthly, weekly };
}
const sum = arr => arr.reduce((a, p) => a + (p.cost || 0), 0);
function group(arr, keyFn) {
  const m = {}; arr.forEach(p => (m[keyFn(p)] = m[keyFn(p)] || []).push(p)); return m;
}

/* ---------- UI state ---------- */
const ui = { tab: 'check', sess: null, sheet: null, draft: null, filter: 'All', q: '', buy: null, setup: null, photo: null };

/* ---------- rendering ---------- */
function render() {
  const app = $('#app');
  if (!db.home) { app.innerHTML = pickHomeView(); return; }
  const views = { check: checkView, list: listView, stock: stockView, budget: budgetView, more: moreView };
  const title = { check: 'Stock check', list: 'Shopping list', stock: 'Home stock', budget: 'Budget', more: 'More' }[ui.tab];
  app.innerHTML = `
    <header><div><h1>${title}</h1><div class="mute">${esc(db.home)}</div></div>
      ${HOMES.length > 1 ? '<button class="chip" data-act="switchHome">Change home</button>' : ''}</header>
    ${views[ui.tab]()}
    ${ui.tab === 'stock' ? '<button class="fab" data-act="addItem" aria-label="Add item">+</button>' : ''}
    <nav><div class="in">${[['check', '✔', 'Check'], ['list', '🛒', 'List'], ['stock', '📦', 'Stock'], ['budget', '₹', 'Budget'], ['more', '⋯', 'More']]
      .map(([k, i, l]) => `<button class="${ui.tab === k ? 'on' : ''}" data-act="tab" data-v="${k}"><span class="ic">${i}</span>${l}</button>`).join('')}</div></nav>
    ${ui.sheet ? `<div class="back" data-act="closeSheet"><div class="sheet" data-stop="1">${sheetHTML()}</div></div>` : ''}`;
}
const chips = (opts, cur, act, extra = '') =>
  `<div class="chips">${opts.map(o => `<button class="chip ${o === cur ? 'on' : ''}" data-act="${act}" data-v="${esc(o)}" ${extra}>${esc(o)}</button>`).join('')}</div>`;

function pickHomeView() {
  return `<header><h1>Monthly Grocery Planner</h1></header>
  <div class="card"><h2 style="margin-top:0">Which home are we planning for?</h2>
  <p class="mute">Each home has its own stock list. You can switch any time.</p>
  <div class="chips">${HOMES.map(h => `<button class="chip big" data-act="setHome" data-v="${h}">${h}</button>`).join('')}</div></div>`;
}

/* --- Check tab (interactive stock check) --- */
function checkView() {
  const items = H().items;
  if (ui.sess) return sessionView();
  const stale = items.filter(isStale), missing = items.filter(i => i.qty == null && !freshCheck(i));
  const l = buildList();
  return `
  ${backupDue() ? `<div class="card" style="background:var(--warn-bg)"><b>Save a backup</b>
    <p class="mute">${backupDays() == null ? 'You have not saved a backup yet.' : 'Last backup was ' + backupDays() + ' days ago.'} Your data lives only on this phone.</p>
    <button class="btn small" data-act="exportJson">Save backup now</button></div>` : ''}
  <div class="card"><h2 style="margin-top:0">Monthly cycle</h2>
    <p>1. Check stock &nbsp; 2. Review list &nbsp; 3. Shop &nbsp; 4. Update stock</p>
    <p class="mute">${items.length} items. ${stale.length} not updated in ${STALE_DAYS}+ days. ${l.all.length} on the shopping list.</p></div>
  <div class="card"><h2 style="margin-top:0">What would you like to check?</h2>
    <div class="chips">
      <button class="chip big" data-act="startCheck" data-v="stale">Items I am unsure about (${stale.length})</button>
      <button class="chip big" data-act="startCheck" data-v="all">Everything (${items.length})</button>
    </div>
    <div class="chips">${CATS.map(c => `<button class="chip" data-act="startCheck" data-v="cat:${esc(c)}">${esc(c)}</button>`).join('')}</div>
    <p class="mute">Tip: take a photo of the shelf first. It stays on screen while you tap Enough, Low or Out.</p>
  </div>
  ${missing.length ? `<div class="card"><b>${missing.length} items have no count yet.</b><p class="mute">Do a stock check, or fill in quantities in the Stock tab so the list can predict what runs out.</p>
    <button class="btn alt" data-act="setupWalk">Set up item details one by one</button></div>` : ''}
  <button class="btn" data-act="tab" data-v="list">See shopping list (${l.all.length})</button>
  <button class="btn alt" data-act="addItem">Add a new item</button>
  <button class="btn alt" data-act="requestItem">Request an item on WhatsApp</button>`;
}
function startCheck(mode) {
  const items = H().items;
  let ids = mode === 'all' ? items : mode === 'stale' ? items.filter(isStale) : items.filter(i => i.category === mode.slice(4));
  if (!ids.length) { toast('Nothing to check. All items are up to date.'); return; }
  ids = ids.slice().sort((a, b) => CATS.indexOf(a.category) - CATS.indexOf(b.category)).map(i => i.id);
  const batches = []; let cur = [], cat = null;
  ids.forEach(id => {
    const c = H().items.find(i => i.id === id).category;
    if (cur.length >= 5 || (cat && c !== cat)) { batches.push(cur); cur = []; }
    cat = c; cur.push(id);
  });
  if (cur.length) batches.push(cur);
  ui.sess = { batches, i: 0 }; ui.photo = null; render(); window.scrollTo(0, 0);
}
function sessionView() {
  const s = ui.sess, items = H().items;
  if (s.i >= s.batches.length) {
    const l = buildList();
    return `<div class="card"><h2 style="margin-top:0">Check complete</h2>
      <p>${l.all.length} items need buying (${l.monthly.length} monthly, ${l.weekly.length} fresh top-up).</p></div>
      <button class="btn" data-act="endCheck" data-v="list">Build my shopping list</button>
      <button class="btn alt" data-act="endCheck" data-v="check">Back to start</button>`;
  }
  const b = s.batches[s.i].map(id => items.find(i => i.id === id)).filter(Boolean);
  const pct = Math.round(s.i / s.batches.length * 100);
  return `<div class="row sp"><b>${esc(b[0].category)}</b><span class="mute">Step ${s.i + 1} of ${s.batches.length}</span></div>
  <div class="progress"><i style="width:${pct}%"></i></div>
  ${ui.photo ? `<img class="ref" src="${ui.photo}" alt="Shelf photo for reference">` : ''}
  <label class="btn alt small" style="display:inline-flex;align-items:center;margin:4px 0">${ui.photo ? 'Retake shelf photo' : 'Add shelf photo for reference'}
    <input type="file" accept="image/*" capture="environment" data-act="photo" hidden></label>
  ${b.map(it => {
    const cur = freshCheck(it) ? it.check.status : '';
    const q = projectedQty(it);
    return `<div class="card"><div class="row">${thumb(it)}<div class="nm">${label(it)}</div></div>
      <div class="sub">${it.brand ? esc(it.brand) + '. ' : ''}${q != null ? 'Estimated at home: ' + fmt(q) + ' ' + it.unit : 'No count yet'}</div>
      <div class="chips">${[['ok', 'Enough'], ['low', 'Low'], ['out', 'Out']].map(([k, l]) =>
        `<button class="chip big ${k} ${cur === k ? 'on' : ''}" data-act="mark" data-id="${it.id}" data-v="${k}">${l}</button>`).join('')}</div></div>`;
  }).join('')}
  <button class="btn" data-act="nextBatch">${s.i === s.batches.length - 1 ? 'Finish' : 'Next'}</button>
  ${s.i > 0 ? '<button class="btn alt" data-act="prevBatch">Back</button>' : ''}
  <button class="btn alt" data-act="endCheck" data-v="check">Stop check</button>`;
}

/* --- List tab --- */
function listView() {
  const l = buildList(), h = H();
  if (!l.all.length) return `<div class="card"><h2 style="margin-top:0">Nothing to buy</h2><p class="mute">Run a stock check, or add counts and monthly use in the Stock tab.</p></div>
    <button class="btn" data-act="tab" data-v="check">Start stock check</button>`;
  const section = (title, arr, note) => {
    if (!arr.length) return '';
    const byCat = group(arr, p => p.it.category);
    return `<h2>${title} <span class="mute">${note || ''}</span></h2>` + CATS.filter(c => byCat[c]).map(c => `
      <div class="card"><h3 style="margin-top:0">${esc(c)}</h3>${byCat[c].map(p => `
        <div class="item ${h.ticked[p.it.id] ? 'done' : ''}">
          <div class="cb ${h.ticked[p.it.id] ? 'on' : ''}" data-act="tick" data-id="${p.it.id}">✓</div>${thumb(p.it)}
          <div class="grow" data-act="tick" data-id="${p.it.id}"><div class="nm">${label(p.it)}</div>
            <div class="sub">${p.it.brand ? esc(p.it.brand) + '. ' : ''}${p.packs} x ${fmt(p.it.pack || 1)} ${esc(p.it.unit)} = ${fmt(p.qty)} ${esc(p.it.unit)}. ${esc(p.reason)}</div></div>
          <div class="right sub">${p.cost != null ? money(p.cost) : 'no price'}</div></div>`).join('')}</div>`).join('');
  };
  const wh = l.monthly.filter(p => p.it.source === 'Wholesale'), sm = l.monthly.filter(p => p.it.source !== 'Wholesale');
  const ticked = l.all.filter(p => h.ticked[p.it.id]).length;
  return `${section('Wholesale', wh, money(sum(wh)))}${section('Supermarket', sm, money(sum(sm)))}
  ${section('Fresh top-up', l.weekly, 'weekly, ' + money(sum(l.weekly)))}
  <div class="card"><div class="row sp"><span>Monthly total (wholesale + supermarket)</span><span class="total">${money(sum(l.monthly))}</span></div>
    <p class="mute">Fresh top-up about ${money(sum(l.weekly))} per week. ${ticked} of ${l.all.length} ticked.</p></div>
  <button class="btn" data-act="startBuy">I am done shopping, update stock</button>
  <button class="btn alt" data-act="shareList">Share or copy this list</button>
  <button class="btn alt" data-act="requestItem">Request an item on WhatsApp</button>`;
}
function listText() {
  const l = buildList(); let t = `Grocery list: ${db.home}\n`;
  const block = (title, arr) => {
    if (!arr.length) return;
    t += `\n${title.toUpperCase()}\n`;
    const byCat = group(arr, p => p.it.category);
    CATS.filter(c => byCat[c]).forEach(c => {
      t += `${c}\n`;
      byCat[c].forEach(p => t += `[ ] ${p.it.name}${p.it.brand ? ' (' + p.it.brand + ')' : ''}: ${p.packs} x ${fmt(p.it.pack || 1)} ${p.it.unit} (${p.cost != null ? money(p.cost) : 'no price'})\n`);
    });
  };
  block('Wholesale', l.monthly.filter(p => p.it.source === 'Wholesale'));
  block('Supermarket', l.monthly.filter(p => p.it.source !== 'Wholesale'));
  block('Fresh top-up (weekly)', l.weekly);
  return t + `\nEstimated monthly total: ${money(sum(l.monthly))}`;
}

/* --- Buy (after shopping) --- */
function startBuy() {
  const l = buildList(), h = H();
  ui.buy = l.all.map(p => ({ id: p.it.id, status: h.ticked[p.it.id] ? 'bought' : null, packs: p.packs, price: p.it.price }));
  ui.sheet = 'buy'; render();
}
function buySheet() {
  const h = H();
  return `<h2 style="margin-top:0">What did you buy?</h2><p class="mute">Tap Bought or Not bought. Not bought items stay on the next list.</p>
  ${ui.buy.map((b, i) => {
    const it = h.items.find(x => x.id === b.id);
    return `<div class="card"><div class="row">${thumb(it)}<div class="nm">${label(it)} <span class="sub">(${fmt(it.pack || 1)} ${esc(it.unit)} packs)</span></div></div>
      <div class="chips"><button class="chip big ok ${b.status === 'bought' ? 'on' : ''}" data-act="buyMark" data-i="${i}" data-v="bought">Bought</button>
      <button class="chip big out ${b.status === 'skip' ? 'on' : ''}" data-act="buyMark" data-i="${i}" data-v="skip">Not bought</button></div>
      ${b.status === 'bought' ? `<div class="grid2"><div><label class="f">Packs bought</label><input type="number" inputmode="decimal" step="any" value="${fmt(b.packs)}" data-buy="${i}" data-k="packs"></div>
      <div><label class="f">Price per pack (Rs)</label><input type="number" inputmode="decimal" step="any" value="${fmt(b.price)}" data-buy="${i}" data-k="price"></div></div>` : ''}</div>`;
  }).join('')}
  <button class="btn" data-act="saveBuy">Save and update stock</button><button class="btn alt" data-act="closeSheet">Cancel</button>`;
}
function saveBuy() {
  const h = H(), date = todayISO(), lines = [], skipped = [];
  const unanswered = ui.buy.filter(b => !b.status).length;
  if (unanswered) { toast(`Answer all items first (${unanswered} left)`); return; }
  ui.buy.forEach(b => {
    const it = h.items.find(x => x.id === b.id);
    if (b.status === 'bought') {
      const packs = b.packs || 0, cur = projectedQty(it) || 0;
      const chk = freshCheck(it); const base = chk && chk.status === 'out' ? 0 : cur;
      it.qty = Math.round((base + packs * (it.pack || 1)) * 100) / 100; it.qtyDate = date; it.bought = date;
      if (b.price != null) it.price = b.price;
      it.check = null; it.carry = false;
      const cost = b.price != null ? packs * b.price : null;
      lines.push({ name: it.name, category: it.category, source: it.source, cost });
    } else { it.carry = true; skipped.push(it.name); }
  });
  const total = lines.reduce((a, x) => a + (x.cost || 0), 0);
  const bySource = {}, byCategory = {};
  lines.forEach(x => { bySource[x.source] = (bySource[x.source] || 0) + (x.cost || 0); byCategory[x.category] = (byCategory[x.category] || 0) + (x.cost || 0); });
  if (lines.length) h.trips.push({ date, total, lines, bySource, byCategory, skipped });
  h.ticked = {}; ui.buy = null; ui.sheet = null; save(); ui.tab = 'budget'; render();
  toast(`Stock updated. ${skipped.length} carried over.`);
  if (backupDays() == null || backupDays() >= 7) {
    ask('Save a backup now?', 'Stock and prices just changed. A backup file protects them if the phone is reset or the app data is cleared.', [
      { label: 'Save backup', fn() { ui.sheet = null; actions.exportJson(); } },
      { label: 'Later', cls: 'alt', fn() { ui.sheet = null; render(); } }]);
  }
}

/* --- Stock tab --- */
function stockView() {
  const items = H().items.filter(i => (ui.filter === 'All' || i.category === ui.filter) && i.name.toLowerCase().includes(ui.q.toLowerCase()));
  const lbl = { ok: 'OK', low: 'Low', out: 'Out', unknown: 'No count' };
  return `<input type="search" placeholder="Search items" value="${esc(ui.q)}" data-search="1">
  ${chips(['All', ...CATS], ui.filter, 'filter')}
  <div class="card" style="padding:4px 14px">${items.map(it => {
    const st = statusOf(it), q = projectedQty(it);
    return `<div class="item" data-act="editItem" data-id="${it.id}">${thumb(it)}<div class="grow"><div class="nm">${label(it)}</div>
      <div class="sub">${it.brand ? esc(it.brand) + '. ' : ''}${q != null ? '~' + fmt(q) + ' ' + esc(it.unit) + ' at home' : 'Tap to add count'}${it.monthly ? '. Uses ' + fmt(it.monthly) + '/month' : ''}</div></div>
      <span class="badge ${st === 'unknown' ? '' : st}">${lbl[st]}</span></div>`;
  }).join('') || '<p class="mute">No items match.</p>'}</div>`;
}
function itemSheet() {
  const d = ui.draft;
  return `<h2 style="margin-top:0">${d.isNew ? 'Add item' : esc(d.name || 'Edit item')}</h2>
  <p class="mute">Type the name in English or in Malayalam. One is enough.</p>
  <label class="f">Name in English</label><input type="text" data-f="name" value="${esc(d.name)}">
  <label class="f">Name in Malayalam</label><input type="text" data-f="nameMl" value="${esc(d.nameMl)}">
  <label class="f">Preferred brand</label><input type="text" data-f="brand" value="${esc(d.brand)}">
  <label class="f">Photo of the item or pack (optional)</label>
  ${d.photo ? `<img class="ref" src="${d.photo}" alt="Item photo">` : ''}
  <div class="row"><label class="btn alt small" style="display:inline-flex;align-items:center">${d.photo ? 'Retake photo' : 'Take or choose photo'}
    <input type="file" accept="image/*" data-act="itemPhoto" hidden></label>
  ${d.photo ? '<button class="btn danger small" data-act="removePhoto">Remove photo</button>' : ''}</div>
  <label class="f">Category</label>${chips(CATS, d.category, 'pick', 'data-f="category"')}
  <label class="f">Unit</label>${chips(UNITS, d.unit, 'pick', 'data-f="unit"')}
  <label class="f">Where to buy</label>${chips(SOURCES, d.source, 'pick', 'data-f="source"')}
  <div class="grid2"><div><label class="f">At home now (${esc(d.unit)})</label><input type="number" inputmode="decimal" step="any" data-f="qty" value="${fmt(d.qty)}"></div>
  <div><label class="f">Reorder at</label><input type="number" inputmode="decimal" step="any" data-f="reorder" value="${fmt(d.reorder)}"></div>
  <div><label class="f">Monthly use</label><input type="number" inputmode="decimal" step="any" data-f="monthly" value="${fmt(d.monthly)}"></div>
  <div><label class="f">Pack size</label><input type="number" inputmode="decimal" step="any" data-f="pack" value="${fmt(d.pack)}"></div>
  <div><label class="f">Last price per pack (Rs)</label><input type="number" inputmode="decimal" step="any" data-f="price" value="${fmt(d.price)}"></div>
  <div><label class="f">Last bought</label><input type="date" data-f="bought" value="${esc(d.bought)}"></div></div>
  <label class="f">Notes (brand etc.)</label><input type="text" data-f="notes" value="${esc(d.notes)}">
  <button class="btn" data-act="saveItem">${ui.setup ? 'Save and next' : 'Save'}</button>
  ${ui.setup ? '<button class="btn alt" data-act="skipSetup">Skip this item</button>' : ''}
  ${d.isNew || ui.setup ? '' : '<button class="btn danger" data-act="deleteItem">Delete item</button>'}
  <button class="btn alt" data-act="closeSheet">${ui.setup ? 'Stop setup' : 'Cancel'}</button>`;
}
function syncDraft() {
  const d = ui.draft; if (!d) return;
  document.querySelectorAll('[data-f]').forEach(el => {
    if (el.tagName !== 'INPUT') return;
    const k = el.dataset.f; d[k] = el.type === 'number' ? num(el.value) : el.value;
  });
}
function saveItem() {
  syncDraft(); const d = ui.draft, h = H();
  if (!(d.name && d.name.trim()) && !(d.nameMl && d.nameMl.trim())) { toast('Type a name in English or Malayalam'); return; }
  const item = { ...d }; delete item.isNew;
  item.nameMl = (item.nameMl || '').trim(); item.name = (item.name || '').trim() || item.nameMl;
  const old = h.items.find(i => i.id === item.id);
  if (old) {
    if (item.qty !== old.qty) { item.qtyDate = todayISO(); item.check = null; }
    Object.assign(old, item);
  } else { if (item.qty != null) item.qtyDate = todayISO(); h.items.push(item); }
  save(); nextSetup(true);
}
function nextSetup(saved) {
  if (ui.setup) {
    ui.setup.i++;
    const it = ui.setup.ids[ui.setup.i] && H().items.find(x => x.id === ui.setup.ids[ui.setup.i]);
    if (it) { ui.draft = { ...it }; ui.sheet = 'item'; render(); return; }
    ui.setup = null; toast('Setup done');
  } else if (saved) toast('Saved');
  ui.sheet = null; ui.draft = null; render();
}

/* --- Budget tab --- */
function budgetView() {
  const l = buildList(), h = H(), trips = h.trips, last = trips[trips.length - 1];
  const estTotal = sum(l.monthly), missing = l.all.filter(p => p.cost == null);
  const bySrc = group(l.monthly, p => p.it.source), byCat = group(l.monthly, p => p.it.category);
  let cmp = '';
  if (last) {
    const diff = estTotal - last.total;
    const catRows = CATS.map(c => ({ c, d: sum(byCat[c] || []) - (last.byCategory[c] || 0) })).filter(r => Math.abs(r.d) >= 1).sort((a, b) => Math.abs(b.d) - Math.abs(a.d)).slice(0, 3);
    const lastMap = {}; last.lines.forEach(x => lastMap[x.name] = x.cost);
    const itemRows = l.monthly.filter(p => p.cost != null && lastMap[p.it.name] != null).map(p => ({ n: p.it.name, d: p.cost - lastMap[p.it.name] }))
      .filter(r => Math.abs(r.d) >= 1).sort((a, b) => Math.abs(b.d) - Math.abs(a.d)).slice(0, 3);
    const sign = d => `<span class="${d > 0 ? 'up' : 'down'}">${d > 0 ? '+' : '-'}${money(Math.abs(d))}</span>`;
    cmp = `<div class="card"><h2 style="margin-top:0">Compared with last trip (${shortDate(last.date)})</h2>
      <p>Last spent <b>${money(last.total)}</b>. This list is <b>${money(estTotal)}</b> ${Math.abs(diff) >= 1 ? sign(diff) : '(about the same)'}.</p>
      ${catRows.length ? '<h3>Biggest category changes</h3>' + catRows.map(r => `<div class="row sp"><span>${esc(r.c)}</span>${sign(r.d)}</div>`).join('') : ''}
      ${itemRows.length ? '<h3>Biggest item changes</h3>' + itemRows.map(r => `<div class="row sp"><span>${esc(r.n)}</span>${sign(r.d)}</div>`).join('') : ''}</div>`;
  }
  return `<div class="card"><div class="mute">Estimated monthly total</div><div class="total">${money(estTotal)}</div>
    <p class="mute">Fresh top-up not included: about ${money(sum(l.weekly))} per week.</p></div>
  ${missing.length ? `<div class="card" style="background:var(--warn-bg)"><b>${missing.length} items have no price.</b>
    <p class="mute">${missing.slice(0, 6).map(p => esc(p.it.name)).join(', ')}${missing.length > 6 ? '...' : ''}. They are not in the total. Add a last price in the Stock tab, or enter it after shopping.</p></div>` : ''}
  <div class="card"><h3 style="margin-top:0">By source</h3>${SOURCES.map(s => `<div class="row sp"><span>${s}</span><b>${money(sum(bySrc[s] || []))}</b></div>`).join('')}
    <h3>By category</h3>${CATS.filter(c => c !== FRESH).map(c => `<div class="row sp"><span>${esc(c)}</span><b>${money(sum(byCat[c] || []))}</b></div>`).join('')}</div>
  ${cmp}
  ${trips.length ? `<h2>Past trips</h2><div class="card">${trips.slice().reverse().slice(0, 6).map(t => `<div class="row sp item"><span>${shortDate(t.date)}</span><b>${money(t.total)}</b></div>`).join('')}</div>` : '<p class="mute">Past trips appear here after you finish shopping.</p>'}`;
}

/* --- More tab --- */
function moreView() {
  return `<div class="card"><h2 style="margin-top:0">Backup</h2>
    <p class="mute">Your data lives only on this phone. Last backup: <b>${db.lastBackup ? shortDate(db.lastBackup) + ' (' + backupDays() + ' days ago)' : 'never'}</b>.</p>
    <p class="mute">Storage protection: <b>${persisted === true ? 'On. The phone will not clear it when space is low.' : persisted === false ? 'Not granted. Installing the app to the home screen usually helps. Keep backups.' : 'Checking...'}</b></p>
    <button class="btn" data-act="exportJson">Save backup file</button>
    <label class="btn alt" style="display:flex;align-items:center;justify-content:center">Restore from backup<input type="file" accept=".json,application/json" data-act="importJson" hidden></label>
    <button class="btn alt" data-act="exportCsv">Export ${esc(db.home)} stock as spreadsheet (CSV)</button></div>
  <div class="card"><h2 style="margin-top:0">This home</h2>
    <button class="btn alt" data-act="setupWalk">Set up item details one by one</button>
    <button class="btn danger" data-act="resetHome">Reset ${esc(db.home)} to starter items</button></div>
  <div class="card"><h2 style="margin-top:0">Install on Android</h2>
    <p class="mute">In Chrome, open the menu and choose Add to Home screen (or Install app). It then opens full screen and works offline.</p>
    <div id="installSlot"></div></div>`;
}

/* --- Request an item by WhatsApp --- */
function requestSheet() {
  const r = ui.req;
  return `<h2 style="margin-top:0">Request an item</h2>
  <p class="mute">This sends a WhatsApp message to whoever does the shopping. It does not change your stock list.</p>
  <label class="f">Your name</label><input type="text" data-r="me" value="${esc(r.me)}">
  <label class="f">What do you need? (English or Malayalam)</label><input type="text" data-r="name" value="${esc(r.name)}">
  <label class="f">How much (optional)</label><input type="text" data-r="qty" placeholder="for example 1 jar or 2 kg" value="${esc(r.qty)}">
  <label class="f">Brand or note (optional)</label><input type="text" data-r="note" value="${esc(r.note)}">
  ${r.photo ? `<img class="ref" src="${r.photo}" alt="Request photo">` : ''}
  <label class="btn alt small" style="display:inline-flex;align-items:center">${r.photo ? 'Retake photo' : 'Add a photo (optional)'}
    <input type="file" accept="image/*" data-act="reqPhoto" hidden></label>
  <button class="btn" data-act="sendRequest">Send on WhatsApp</button>
  <button class="btn alt" data-act="closeSheet">Cancel</button>`;
}
function syncReq() {
  document.querySelectorAll('[data-r]').forEach(el => { ui.req[el.dataset.r] = el.value; });
}
async function sendRequest() {
  syncReq(); const r = ui.req;
  if (!r.name.trim()) { toast('Type what you need'); return; }
  db.me = r.me.trim(); save();
  const text = `Grocery request (${db.home})\nItem: ${r.name.trim()}` + (r.qty.trim() ? `\nQuantity: ${r.qty.trim()}` : '') +
    (r.note.trim() ? `\nNote: ${r.note.trim()}` : '') + (db.me ? `\nFrom: ${db.me}` : '');
  try {
    if (r.photo && navigator.canShare) {
      const blob = await (await fetch(r.photo)).blob();
      const file = new File([blob], 'item.jpg', { type: 'image/jpeg' });
      if (navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], text }); ui.sheet = null; render(); return; }
    }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  window.open('https://wa.me/?text=' + encodeURIComponent(text + (r.photo ? '\n(Photo could not be attached. Send it separately.)' : '')), '_blank');
  ui.sheet = null; render();
}
function shrink(file, max) {
  return new Promise(resolve => {
    const rd = new FileReader();
    rd.onload = () => {
      const img = new Image();
      img.onload = () => {
        const k = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); resolve(c.toDataURL('image/jpeg', 0.7));
      };
      img.src = rd.result;
    };
    rd.readAsDataURL(file);
  });
}

/* --- Sheets and dialogs --- */
function sheetHTML() {
  if (ui.sheet === 'item') return itemSheet();
  if (ui.sheet === 'buy') return buySheet();
  if (ui.sheet === 'request') return requestSheet();
  if (ui.sheet === 'home') return `<h2 style="margin-top:0">Switch home</h2><p class="mute">Items and quantities are never mixed between homes.</p>
    <div class="chips">${HOMES.map(h => `<button class="chip big ${h === db.home ? 'on' : ''}" data-act="setHome" data-v="${h}">${h}</button>`).join('')}</div>
    <button class="btn alt" data-act="closeSheet">Cancel</button>`;
  if (ui.sheet && ui.sheet.dialog) {
    const d = ui.sheet.dialog;
    return `<h2 style="margin-top:0">${esc(d.title)}</h2><p>${esc(d.text)}</p>
      ${d.buttons.map((b, i) => `<button class="btn ${b.cls || ''}" data-act="dialog" data-i="${i}">${esc(b.label)}</button>`).join('')}`;
  }
  return '';
}
function ask(title, text, buttons) { ui.sheet = { dialog: { title, text, buttons } }; render(); }

/* ---------- actions ---------- */
const actions = {
  tab(el) { ui.tab = el.dataset.v; ui.sess = null; window.scrollTo(0, 0); render(); },
  setHome(el) { db.home = el.dataset.v; ensureHome(db.home); ui.sheet = null; ui.sess = null; ui.tab = 'check'; save(); render(); askPersist(); },
  switchHome() { ui.sheet = 'home'; render(); },
  closeSheet() { ui.sheet = null; ui.draft = null; ui.buy = null; ui.setup = null; render(); },
  startCheck(el) { startCheck(el.dataset.v); },
  mark(el) {
    const it = H().items.find(i => i.id === el.dataset.id); if (!it) return;
    const cur = freshCheck(it);
    it.check = cur && cur.status === el.dataset.v ? null : { status: el.dataset.v, date: todayISO() };
    save(); render();
  },
  nextBatch() { ui.sess.i++; save(); render(); window.scrollTo(0, 0); },
  prevBatch() { ui.sess.i = Math.max(0, ui.sess.i - 1); render(); window.scrollTo(0, 0); },
  endCheck(el) { ui.sess = null; ui.photo = null; ui.tab = el.dataset.v; save(); render(); },
  tick(el) { const h = H(); h.ticked[el.dataset.id] = !h.ticked[el.dataset.id]; save(); render(); },
  shareList() {
    const t = listText();
    if (navigator.share) navigator.share({ title: 'Grocery list', text: t }).catch(() => {});
    else if (navigator.clipboard) navigator.clipboard.writeText(t).then(() => toast('List copied'));
    else toast('Sharing not supported here');
  },
  startBuy() { startBuy(); },
  buyMark(el) { const b = ui.buy[+el.dataset.i]; b.status = b.status === el.dataset.v ? null : el.dataset.v; syncBuy(); render(); },
  saveBuy() { syncBuy(); saveBuy(); },
  requestItem() { ui.req = { me: db.me || '', name: '', qty: '', note: '', photo: '' }; ui.sheet = 'request'; render(); },
  sendRequest() { sendRequest(); },
  removePhoto() { syncDraft(); ui.draft.photo = ''; render(); },
  filter(el) { ui.filter = el.dataset.v; render(); },
  addItem() { ui.draft = { id: uid(), isNew: true, name: '', category: CATS[0], unit: 'kg', source: 'Supermarket', pack: 1, qty: null, reorder: null, monthly: null, price: null, bought: '', notes: '', brand: '', nameMl: '', photo: '', qtyDate: '', check: null, carry: false }; ui.sheet = 'item'; render(); },
  editItem(el) { ui.draft = { ...H().items.find(i => i.id === el.dataset.id) }; ui.sheet = 'item'; render(); },
  pick(el) { syncDraft(); ui.draft[el.dataset.f] = el.dataset.v; render(); },
  saveItem() { saveItem(); },
  skipSetup() { nextSetup(false); },
  deleteItem() {
    const id = ui.draft.id, name = ui.draft.name;
    ask('Delete ' + name + '?', 'This removes it from the stock list for ' + db.home + '.', [
      { label: 'Delete', cls: 'danger', fn() { const h = H(); h.items = h.items.filter(i => i.id !== id); save(); ui.sheet = null; ui.draft = null; render(); } },
      { label: 'Keep it', cls: 'alt', fn() { ui.sheet = 'item'; render(); } }]);
  },
  setupWalk() {
    const ids = H().items.filter(i => i.qty == null || i.monthly == null).map(i => i.id);
    if (!ids.length) { toast('All items already have details'); return; }
    ui.setup = { ids, i: 0 }; ui.draft = { ...H().items.find(i => i.id === ids[0]) }; ui.sheet = 'item'; render();
  },
  resetHome() {
    ask('Reset ' + db.home + '?', 'All quantities, prices and past trips for this home will be replaced by the starter list.', [
      { label: 'Reset', cls: 'danger', fn() { delete db.homes[db.home]; ensureHome(db.home); save(); ui.sheet = null; render(); toast('Reset done'); } },
      { label: 'Cancel', cls: 'alt', fn() { ui.sheet = null; render(); } }]);
  },
  dialog(el) { ui.sheet.dialog.buttons[+el.dataset.i].fn(); },
  exportJson() {
    db.lastBackup = todayISO(); save();
    download(`grocery-backup-${todayISO()}.json`, JSON.stringify(db), 'application/json');
    toast('Backup saved to your Downloads'); render();
  },
  exportCsv() {
    const cols = ['Item', 'Category', 'Unit', 'Current qty', 'Reorder at', 'Monthly use', 'Source', 'Pack size', 'Last price', 'Last bought', 'Notes', 'Brand', 'Malayalam name'];
    const q = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
    const rows = H().items.map(i => [i.name, i.category, i.unit, i.qty, i.reorder, i.monthly, i.source, i.pack, i.price, i.bought, i.notes, i.brand, i.nameMl].map(q).join(','));
    download(`${db.home}-inventory.csv`, [cols.map(q).join(','), ...rows].join('\n'), 'text/csv');
  }
};
function syncBuy() {
  document.querySelectorAll('[data-buy]').forEach(el => { ui.buy[+el.dataset.buy][el.dataset.k] = num(el.value); });
}
function download(name, text, type) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (!el || el.tagName === 'INPUT') return;
  if (el.classList.contains('back') && e.target.closest('[data-stop]')) return;
  const fn = actions[el.dataset.act]; if (fn) fn(el, e);
});
document.addEventListener('change', e => {
  const el = e.target;
  if (el.dataset.act === 'itemPhoto' && el.files[0]) {
    syncDraft(); shrink(el.files[0], 320).then(d => { ui.draft.photo = d; render(); });
  } else if (el.dataset.act === 'reqPhoto' && el.files[0]) {
    syncReq(); shrink(el.files[0], 900).then(d => { ui.req.photo = d; render(); });
  } else if (el.dataset.act === 'photo' && el.files[0]) {
    const r = new FileReader(); r.onload = () => { ui.photo = r.result; render(); }; r.readAsDataURL(el.files[0]);
  } else if (el.dataset.act === 'importJson' && el.files[0]) {
    const r = new FileReader();
    r.onload = () => {
      try { const d = JSON.parse(r.result); if (!d.homes) throw 0; db = d; save(); render(); toast('Backup restored'); }
      catch (x) { toast('That file is not a valid backup'); }
    };
    r.readAsText(el.files[0]);
  } else if (el.dataset.buy != null) { syncBuy(); }
});
document.addEventListener('input', e => {
  if (e.target.dataset.search) {
    ui.q = e.target.value; const pos = e.target.selectionStart; render();
    const s = document.querySelector('[data-search]'); if (s) { s.focus(); s.setSelectionRange(pos, pos); }
  }
});

/* ---------- install prompt and service worker ---------- */
let deferredInstall = null;
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault(); deferredInstall = e;
  const slot = $('#installSlot'); if (slot) slot.innerHTML = '<button class="btn" data-act="install">Install app</button>';
});
actions.install = () => { if (deferredInstall) { deferredInstall.prompt(); deferredInstall = null; } };
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});

if (HOMES.length === 1 && db.home !== HOMES[0]) { db.home = HOMES[0]; ensureHome(db.home); save(); }
render();
askPersist();
