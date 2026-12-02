/**
 * @file verify.js
 * @description Strona weryfikacji vouchera (#/weryfikuj/<kod>). Otwiera się po zeskanowaniu
 * kodu QR z biletu. Każdy widzi status kodu; administrator może dodatkowo oznaczyć voucher
 * jako wykorzystany (realizacja u partnera).
 */
import { ordersService } from '../api/ordersService.js';
import { adminService } from '../api/adminService.js';
import { authService } from '../api/authService.js';
import { CODE_STATUSES } from '../config.js';
import { pln, esc, fmtDate, fmtDateTime, statusBadge } from '../utils.js';

/** Ikona i opis dla każdego statusu kodu. */
const STATUS_INFO = {
  active: ['✅', 'Voucher jest ważny i może zostać zrealizowany.'],
  used: ['☑️', 'Ten voucher został już wykorzystany.'],
  expired: ['⌛', 'Termin ważności vouchera minął.'],
  cancelled: ['⛔', 'Zamówienie zostało anulowane – voucher jest nieważny.'],
};

/**
 * Renderuje wynik weryfikacji dla podanego kodu.
 * @param {string} code
 * @param {boolean} isAdmin
 * @returns {Promise<string>} HTML.
 */
async function resultHtml(code, isAdmin) {
  try {
    const r = await ordersService.verifyCode(code);
    const [icon, text] = STATUS_INFO[r.status] || ['❔', ''];
    return `<div class="verify-result v-${r.status}"><div class="big">${icon}</div>
    <h2>${esc(r.voucherName)} · ${pln(r.value)}</h2>${statusBadge(r.status, CODE_STATUSES)}<p>${text}</p>
    <dl class="ticket-meta"><div><dt>Kod</dt><dd class="mono">${esc(r.code)}</dd></div><div><dt>Ważny do</dt><dd>${fmtDate(r.validUntil)}</dd></div>
    <div><dt>Kupujący</dt><dd>${esc(r.buyerName)}</dd></div>${r.usedAt ? `<div><dt>Wykorzystano</dt><dd>${fmtDateTime(r.usedAt)}</dd></div>` : ''}</dl>
    ${isAdmin && r.status === 'active' ? `<button class="btn" id="redeem" data-code="${esc(r.code)}">Oznacz jako wykorzystany</button>` : ''}</div>`;
  } catch (err) {
    return `<div class="verify-result v-cancelled"><div class="big">❌</div><h2>Nie znaleziono vouchera</h2><p>${esc(err.message)}</p></div>`;
  }
}

/**
 * Renderuje stronę weryfikacji (formularz + wynik).
 * @param {HTMLElement} app Kontener główny.
 * @param {{id?:string}} params params.id – kod z adresu URL.
 * @returns {Promise<void>}
 */
export async function renderVerify(app, { id } = {}) {
  const code = id ? decodeURIComponent(id).toUpperCase() : '';
  const isAdmin = await authService.isAdmin();
  app.innerHTML = `<h1>Weryfikacja vouchera</h1><div class="panel narrow verify">
  <form id="vf" class="row" novalidate><input name="code" placeholder="XXXX-XXXX-XXXX" value="${esc(code)}" aria-label="Kod vouchera" style="flex:1;text-transform:uppercase"><button class="btn">Sprawdź</button></form>
  <div id="vres">${code ? await resultHtml(code, isAdmin) : '<p class="cat">Wpisz kod z biletu lub zeskanuj kod QR.</p>'}</div>
  ${isAdmin ? '<p><a href="#/admin" style="color:var(--p)">← Panel admina</a></p>' : ''}</div>`;

  document.getElementById('vf').onsubmit = (e) => {
    e.preventDefault();
    const v = String(new FormData(/** @type {HTMLFormElement} */ (e.target)).get('code') || '').trim().toUpperCase();
    if (v) location.hash = '#/weryfikuj/' + encodeURIComponent(v);
  };
  const btn = document.getElementById('redeem');
  if (btn)
    btn.onclick = async () => {
      btn.disabled = true;
      try {
        await adminService.redeemCode(btn.dataset.code);
        document.getElementById('vres').innerHTML = await resultHtml(code, isAdmin);
      } catch (err) {
        alert(err.message);
        btn.disabled = false;
      }
    };
}
