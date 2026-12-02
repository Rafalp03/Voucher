/**
 * @file admin.js
 * @description Panel administracyjny (tylko rola 'admin'). Zakładki:
 *  - #/admin              – pulpit: statystyki, ostatnie zamówienia, szybka weryfikacja kodu,
 *  - #/admin/zamowienia   – wszystkie zamówienia: filtry, sortowanie, szczegóły, zmiana statusu,
 *  - #/admin/uzytkownicy  – lista kont i reset hasła (hasło tymczasowe lub ustawione ręcznie).
 * Dostęp chroni router (guard) oraz – niezależnie – serwis (w API: kod 403).
 */
import { adminService } from '../api/adminService.js';
import { authService } from '../api/authService.js';
import { ORDER_STATUSES, CODE_STATUSES } from '../config.js';
import { pln, esc, fmtDate, fmtDateTime, statusBadge, isStrongPassword } from '../utils.js';
import { ticketStatus } from './tickets.js';

/** Zakładki panelu: segment URL → etykieta. */
const TABS = [
  ['', '📊 Pulpit'],
  ['zamowienia', '🧾 Zamówienia'],
  ['uzytkownicy', '👥 Użytkownicy'],
];

/** Statusy, które liczą się do przychodu. */
const PAID = new Set(['paid', 'completed']);

/**
 * Nawigacja zakładek panelu.
 * @param {string} active Aktywna zakładka.
 * @returns {string}
 */
const tabsHtml = (active) =>
  `<nav class="admin-tabs" aria-label="Sekcje panelu">${TABS.map(([id, label]) => `<a href="#/admin${id ? '/' + id : ''}" class="chip ${id === active ? 'active' : ''}">${label}</a>`).join('')}
  <a href="#/weryfikuj" class="chip">🔎 Weryfikacja kodów</a></nav>`;

/**
 * Liczy statystyki dla listy zamówień.
 * @param {any[]} orders
 * @returns {{count:number, revenue:number, vouchers:number, avg:number, used:number}}
 */
export function orderStats(orders) {
  const paid = orders.filter((o) => PAID.has(o.status));
  const revenue = paid.reduce((s, o) => s + o.total, 0);
  const codes = paid.flatMap((o) => o.items.flatMap((i) => i.codes || []));
  return { count: orders.length, revenue, vouchers: codes.length, avg: paid.length ? revenue / paid.length : 0, used: codes.filter((c) => c.status === 'used').length };
}

/** Kafelek statystyki. */
const stat = (label, value, hint = '') => `<div class="stat"><span class="cat">${label}</span><strong>${value}</strong>${hint ? `<small>${hint}</small>` : ''}</div>`;

/** Krótkie podsumowanie pozycji, np. „Dzień w SPA ×1 +1 inne”. */
const itemsSummary = (o) => {
  const [first, ...rest] = o.items;
  return first ? `${esc(first.name)} ×${first.qty}${rest.length ? ` <span class="cat">+${rest.length}</span>` : ''}` : '—';
};

const methodLabel = (m) => (m === 'blik' ? 'BLIK' : 'Karta');

/**
 * Renderuje panel admina.
 * @param {HTMLElement} app Kontener główny.
 * @param {{id?:string}} params params.id – zakładka.
 * @returns {Promise<void>}
 */
export async function renderAdmin(app, { id = '' } = {}) {
  if (!(await authService.isAdmin())) {
    app.innerHTML = `<div class="panel empty">⛔ Brak uprawnień administratora.</div>`;
    return;
  }
  const tab = TABS.some(([t]) => t === id) ? id : '';
  app.innerHTML = `<div class="admin-head"><h1>Panel administracyjny</h1>${tabsHtml(tab)}</div><div id="admin-body"><div class="panel empty">Ładowanie…</div></div>`;
  const body = /** @type {HTMLElement} */ (document.getElementById('admin-body'));
  if (tab === 'zamowienia') return renderOrders(body);
  if (tab === 'uzytkownicy') return renderUsers(body);
  return renderDashboard(body);
}

// ---------------------------------------------------------------------------
// Pulpit
// ---------------------------------------------------------------------------

/** @param {HTMLElement} body */
async function renderDashboard(body) {
  const [orders, users] = await Promise.all([adminService.listOrders(), adminService.listUsers()]);
  const s = orderStats(orders);
  const byStatus = Object.keys(ORDER_STATUSES).map((k) => [k, orders.filter((o) => o.status === k).length]).filter(([, n]) => n);
  body.innerHTML = `<div class="stats">${stat('Zamówienia', s.count)}${stat('Przychód', pln(s.revenue), 'opłacone + zrealizowane')}
  ${stat('Sprzedane vouchery', s.vouchers, `${s.used} wykorzystanych`)}${stat('Śr. wartość', pln(s.avg))}${stat('Użytkownicy', users.length, `${users.filter((u) => u.role === 'admin').length} admin.`)}</div>
  <div class="layout admin-dash"><div class="panel"><div class="row" style="justify-content:space-between;margin-top:0"><h3 style="margin:0">Ostatnie zamówienia</h3><a class="btn small ghost" href="#/admin/zamowienia">Wszystkie →</a></div>
  <div class="table-wrap"><table class="table"><thead><tr><th>Nr</th><th>Data</th><th>Klient</th><th class="num">Suma</th><th>Status</th></tr></thead><tbody>
  ${orders.slice(0, 6).map((o) => `<tr><td class="mono">${esc(o.id)}</td><td>${fmtDateTime(o.createdAt)}</td><td>${esc(o.customerName)}</td><td class="num">${pln(o.total)}</td><td>${statusBadge(o.status, ORDER_STATUSES)}</td></tr>`).join('') || '<tr><td colspan="5" class="cat">Brak zamówień.</td></tr>'}
  </tbody></table></div></div>
  <div class="panel"><h3>Szybka weryfikacja kodu</h3><form id="qv" class="row" novalidate><input name="code" placeholder="XXXX-XXXX-XXXX" aria-label="Kod vouchera" style="flex:1;text-transform:uppercase"><button class="btn small">Sprawdź</button></form>
  <h3>Statusy zamówień</h3>${byStatus.map(([k, n]) => `<div class="row" style="justify-content:space-between;margin:8px 0">${statusBadge(k, ORDER_STATUSES)}<strong>${n}</strong></div>`).join('') || '<p class="cat">Brak danych.</p>'}</div></div>`;

  document.getElementById('qv').onsubmit = (e) => {
    e.preventDefault();
    const v = String(new FormData(/** @type {HTMLFormElement} */ (e.target)).get('code') || '').trim().toUpperCase();
    if (v) location.hash = '#/weryfikuj/' + encodeURIComponent(v);
  };
}

// ---------------------------------------------------------------------------
// Zamówienia
// ---------------------------------------------------------------------------

/**
 * Filtruje i sortuje zamówienia według stanu panelu.
 * @param {any[]} orders
 * @param {{status:string,q:string,from:string,to:string,sort:string,dir:'asc'|'desc'}} f
 * @returns {any[]}
 */
export function filterOrders(orders, f) {
  const q = f.q.trim().toLowerCase();
  const list = orders.filter((o) => {
    if (f.status && o.status !== f.status) return false;
    const day = String(o.createdAt).slice(0, 10); // RRRR-MM-DD – porównanie leksykalne
    if (f.from && day < f.from) return false;
    if (f.to && day > f.to) return false;
    if (!q) return true;
    // Wyszukiwanie po numerze, kliencie, e-mailu, nazwie vouchera i kodzie.
    const hay = [o.id, o.customerName, o.email, ...o.items.flatMap((i) => [i.name, ...(i.codes || []).map((c) => c.code)])].join(' ').toLowerCase();
    return hay.includes(q);
  });
  const key = { date: (o) => o.createdAt, total: (o) => o.total, customer: (o) => o.customerName.toLowerCase(), id: (o) => o.id, status: (o) => o.status }[f.sort];
  list.sort((a, b) => {
    const [x, y] = [key(a), key(b)];
    const cmp = typeof x === 'number' ? x - y : String(x).localeCompare(String(y), 'pl');
    return f.dir === 'asc' ? cmp : -cmp;
  });
  return list;
}

/** @param {HTMLElement} body */
async function renderOrders(body) {
  let orders = await adminService.listOrders();
  const f = { status: '', q: '', from: '', to: '', sort: 'date', dir: /** @type {'asc'|'desc'} */ ('desc') };
  /** Numery zamówień z rozwiniętymi szczegółami. */
  const open = new Set();

  body.innerHTML = `<div class="panel toolbar"><input id="f-q" type="search" placeholder="Szukaj: nr, klient, e-mail, voucher, kod…" aria-label="Szukaj">
  <select id="f-status" aria-label="Status"><option value="">Wszystkie statusy</option>${Object.entries(ORDER_STATUSES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
  <label class="inline">Od <input id="f-from" type="date"></label><label class="inline">Do <input id="f-to" type="date"></label>
  <button class="btn small ghost" id="f-reset">Wyczyść</button></div><div id="o-stats" class="stats"></div><div class="panel"><div id="o-table"></div></div>`;

  /** Nagłówek kolumny z możliwością sortowania. */
  const th = (key, label, cls = '') =>
    `<th class="${cls}"><button class="sort ${f.sort === key ? 'on' : ''}" data-sort="${key}" aria-label="Sortuj: ${label}">${label}${f.sort === key ? (f.dir === 'asc' ? ' ▲' : ' ▼') : ''}</button></th>`;

  /** Szczegóły zamówienia (rozwinięty wiersz). */
  const detail = (o) => `<tr class="detail-row"><td colspan="8"><div class="order-detail">
    <div><h4>Pozycje i kody voucherów</h4>${o.items.map((i) => `<div class="od-item"><div class="row" style="justify-content:space-between;margin:4px 0"><strong>${esc(i.name)}</strong><span>${pln(i.value)} × ${i.qty} = ${pln(i.value * i.qty)}</span></div>
      <div class="codes">${(i.codes || []).map((c) => `<a class="code-chip" href="#/weryfikuj/${encodeURIComponent(c.code)}" title="Weryfikuj">${esc(c.code)} ${statusBadge(ticketStatus(o, c), CODE_STATUSES)}</a>`).join('')}</div></div>`).join('')}</div>
    <div><h4>Klient</h4><p>${esc(o.customerName)}<br><a href="mailto:${esc(o.email)}">${esc(o.email)}</a><br><span class="cat">${o.userEmail ? 'Konto: ' + esc(o.userEmail) : 'Zakup jako gość'}</span></p>
      <p class="cat">Ważne do ${fmtDate(o.validUntil)}${o.updatedAt ? ' · zmiana statusu ' + fmtDateTime(o.updatedAt) : ''}</p>
      <h4>Zmień status</h4><div class="row"><select data-status-for="${esc(o.id)}" aria-label="Nowy status">${Object.entries(ORDER_STATUSES).map(([k, v]) => `<option value="${k}" ${k === o.status ? 'selected' : ''}>${v}</option>`).join('')}</select>
      <button class="btn small" data-save="${esc(o.id)}">Zapisz</button></div></div></div></td></tr>`;

  /** Odświeża statystyki i tabelę (pola filtrów zostają – nie tracą fokusu). */
  const draw = () => {
    const list = filterOrders(orders, f);
    const s = orderStats(list);
    document.getElementById('o-stats').innerHTML = stat('Wyniki', s.count) + stat('Przychód', pln(s.revenue)) + stat('Vouchery', s.vouchers) + stat('Śr. wartość', pln(s.avg));
    document.getElementById('o-table').innerHTML = `<div class="table-wrap"><table class="table orders-table"><thead><tr>
      ${th('id', 'Nr')}${th('date', 'Data')}${th('customer', 'Klient')}<th class="hide-sm">Pozycje</th>${th('total', 'Suma', 'num')}${th('status', 'Status')}<th class="hide-sm">Płatność</th><th></th></tr></thead><tbody>
      ${list.map((o) => `<tr class="order-row ${open.has(o.id) ? 'open' : ''}" data-id="${esc(o.id)}" tabindex="0"><td class="mono">${esc(o.id)}</td><td>${fmtDateTime(o.createdAt)}</td>
        <td>${esc(o.customerName)}<br><small class="cat-l">${esc(o.email)}</small></td><td class="hide-sm">${itemsSummary(o)}</td><td class="num"><strong>${pln(o.total)}</strong></td>
        <td>${statusBadge(o.status, ORDER_STATUSES)}</td><td class="hide-sm">${methodLabel(o.paymentMethod)}</td><td class="chev">${open.has(o.id) ? '▴' : '▾'}</td></tr>${open.has(o.id) ? detail(o) : ''}`).join('') ||
        '<tr><td colspan="8" class="empty">Brak zamówień spełniających kryteria.</td></tr>'}</tbody></table></div>`;
  };

  // Zdarzenia filtrów.
  const bind = (sel, key, ev = 'input') =>
    document.getElementById(sel).addEventListener(ev, (e) => {
      f[key] = /** @type {HTMLInputElement} */ (e.target).value;
      draw();
    });
  bind('f-q', 'q');
  bind('f-status', 'status', 'change');
  bind('f-from', 'from', 'change');
  bind('f-to', 'to', 'change');
  document.getElementById('f-reset').onclick = () => {
    Object.assign(f, { status: '', q: '', from: '', to: '' });
    ['f-q', 'f-status', 'f-from', 'f-to'].forEach((i) => (/** @type {HTMLInputElement} */ (document.getElementById(i)).value = ''));
    draw();
  };

  // Delegacja zdarzeń w tabeli: sortowanie, rozwijanie wierszy, zapis statusu.
  const table = document.getElementById('o-table');
  table.addEventListener('click', async (e) => {
    const t = /** @type {HTMLElement} */ (e.target);
    const sortBtn = t.closest('[data-sort]');
    if (sortBtn) {
      const key = sortBtn.dataset.sort;
      f.dir = f.sort === key && f.dir === 'desc' ? 'asc' : 'desc';
      f.sort = key;
      return draw();
    }
    const save = t.closest('[data-save]');
    if (save) {
      const id = save.dataset.save;
      const sel = /** @type {HTMLSelectElement} */ (table.querySelector(`[data-status-for="${CSS.escape(id)}"]`));
      save.disabled = true;
      try {
        const updated = await adminService.updateOrderStatus(id, sel.value);
        orders = orders.map((o) => (o.id === id ? updated : o));
        draw();
      } catch (err) {
        alert(err.message);
        save.disabled = false;
      }
      return;
    }
    if (t.closest('.detail-row, a, select, button')) return;
    const row = t.closest('.order-row');
    if (row) {
      const id = row.dataset.id;
      open.has(id) ? open.delete(id) : open.add(id);
      draw();
    }
  });
  // Dostępność: Enter na wierszu rozwija szczegóły.
  table.addEventListener('keydown', (e) => {
    const row = /** @type {HTMLElement} */ (e.target).closest?.('.order-row');
    if (row && e.key === 'Enter') row.click();
  });
  draw();
}

// ---------------------------------------------------------------------------
// Użytkownicy i reset hasła
// ---------------------------------------------------------------------------

/** @param {HTMLElement} body */
async function renderUsers(body) {
  const me = await authService.current();
  let users = await adminService.listUsers();
  let q = '';

  body.innerHTML = `<div class="panel toolbar"><input id="u-q" type="search" placeholder="Szukaj po imieniu lub e-mailu…" aria-label="Szukaj użytkownika"><span class="cat" id="u-count"></span></div>
  <div class="panel"><div id="u-table"></div></div>
  <dialog id="reset-dlg" class="dialog" aria-labelledby="reset-title"></dialog>`;

  const draw = () => {
    const list = users.filter((u) => (u.name + ' ' + u.email).toLowerCase().includes(q.trim().toLowerCase()));
    document.getElementById('u-count').textContent = `${list.length} z ${users.length}`;
    document.getElementById('u-table').innerHTML = `<div class="table-wrap"><table class="table"><thead><tr><th>Imię</th><th>E-mail</th><th>Rola</th><th class="hide-sm">Konto od</th><th class="num">Zamówienia</th><th>Akcje</th></tr></thead><tbody>
    ${list.map((u) => `<tr><td>${esc(u.name)}${u.mustChangePassword ? '<br><span class="status s-pending">Wymagana zmiana hasła</span>' : ''}</td><td>${esc(u.email)}</td>
      <td>${u.role === 'admin' ? '<span class="status s-admin">Admin</span>' : '<span class="status s-user">Klient</span>'}</td><td class="hide-sm">${fmtDate(u.createdAt)}</td>
      <td class="num">${u.orderCount}${u.totalSpent ? `<br><small class="cat-l">${pln(u.totalSpent)}</small>` : ''}</td>
      <td>${u.email === me?.email ? '<span class="cat">to Ty</span>' : `<button class="btn small ghost" data-reset="${esc(u.email)}">🔑 Resetuj hasło</button>`}</td></tr>`).join('') ||
      '<tr><td colspan="6" class="empty">Brak użytkowników.</td></tr>'}</tbody></table></div>`;
  };

  document.getElementById('u-q').addEventListener('input', (e) => {
    q = /** @type {HTMLInputElement} */ (e.target).value;
    draw();
  });

  const dlg = /** @type {HTMLDialogElement} */ (document.getElementById('reset-dlg'));

  /**
   * Otwiera okno resetu hasła dla użytkownika.
   * Krok 1: wybór trybu (wygeneruj / ustaw ręcznie). Krok 2: jednorazowe pokazanie hasła.
   * @param {string} email
   */
  const openReset = (email) => {
    const u = users.find((x) => x.email === email);
    dlg.innerHTML = `<form method="dialog" id="reset-form" novalidate><h3 id="reset-title">Reset hasła</h3>
      <p>Użytkownik: <strong>${esc(u.name)}</strong> (${esc(u.email)})</p>
      <label class="radio"><input type="radio" name="mode" value="gen" checked> Wygeneruj hasło tymczasowe</label>
      <label class="radio"><input type="radio" name="mode" value="own"> Ustaw hasło ręcznie</label>
      <div id="own-wrap" hidden><label for="own-pass">Nowe hasło (min. 8 znaków, litera i cyfra)</label><input id="own-pass" name="pass" type="text" autocomplete="off"></div>
      <div class="note">Po resecie użytkownik będzie musiał ustawić własne hasło przy najbliższym logowaniu.</div>
      <div id="err" class="error" role="alert"></div>
      <div class="row" style="justify-content:flex-end"><button type="button" class="btn small ghost" id="dlg-cancel">Anuluj</button><button class="btn small" id="dlg-ok">Resetuj hasło</button></div></form>`;
    const form = /** @type {HTMLFormElement} */ (dlg.querySelector('form'));
    form.querySelectorAll('[name=mode]').forEach((r) =>
      r.addEventListener('change', () => (document.getElementById('own-wrap').hidden = form.mode.value !== 'own')),
    );
    document.getElementById('dlg-cancel').onclick = () => dlg.close();
    form.onsubmit = async (e) => {
      e.preventDefault();
      const own = form.mode.value === 'own';
      const pass = form.pass.value;
      if (own && !isStrongPassword(pass)) return (document.getElementById('err').textContent = 'Hasło: min. 8 znaków, w tym litera i cyfra.');
      try {
        const r = await adminService.resetPassword(email, own ? { password: pass } : {});
        // Hasło pokazywane jest tylko raz – nie jest nigdzie zapisywane jawnie.
        dlg.innerHTML = `<h3>Hasło zostało zresetowane</h3><p>Przekaż użytkownikowi <strong>${esc(r.email)}</strong> nowe hasło:</p>
          <div class="temp-pass"><code id="tp">${esc(r.temporaryPassword)}</code><button class="btn small ghost" id="copy">Kopiuj</button></div>
          <div class="note">⚠️ Hasło jest widoczne tylko teraz. Przy logowaniu użytkownik zostanie poproszony o ustawienie własnego.</div>
          <div class="row" style="justify-content:flex-end"><button class="btn small" id="dlg-close">Gotowe</button></div>`;
        document.getElementById('copy').onclick = async (ev) => {
          await navigator.clipboard?.writeText(r.temporaryPassword).catch(() => null);
          /** @type {HTMLElement} */ (ev.target).textContent = 'Skopiowano ✓';
        };
        document.getElementById('dlg-close').onclick = () => dlg.close();
        users = await adminService.listUsers();
        draw();
      } catch (err) {
        document.getElementById('err').textContent = err.message;
      }
    };
    dlg.showModal();
  };

  document.getElementById('u-table').addEventListener('click', (e) => {
    const b = /** @type {HTMLElement} */ (e.target).closest('[data-reset]');
    if (b) openReset(b.dataset.reset);
  });
  draw();
}
