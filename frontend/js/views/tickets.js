/**
 * @file tickets.js
 * @description Komponent „biletów” – kupione vouchery z kodem QR i przyciskami pobierania
 * (PNG / PDF). Używany na ekranie sukcesu i w historii zamówień na koncie użytkownika.
 */
import { CODE_STATUSES } from '../config.js';
import { pln, esc, fmtDate, verifyUrl, statusBadge, tierText } from '../utils.js';
import { qrSvg } from '../lib/qr.js';

/**
 * Wylicza status kodu po stronie widoku (bez zapytania do API).
 * @param {any} order Zamówienie.
 * @param {{status:string}} entry Wpis kodu.
 * @returns {'active'|'used'|'expired'|'cancelled'}
 */
export function ticketStatus(order, entry) {
  if (order.status === 'cancelled' || order.status === 'refunded') return 'cancelled';
  if (entry.status === 'used') return 'used';
  if (order.validUntil && new Date(order.validUntil) < new Date()) return 'expired';
  return 'active';
}

/**
 * Spłaszcza zamówienie do listy biletów (po jednym na każdy kod).
 * @param {any} order
 * @param {import('../mock/data.js').Voucher[]} vouchers Katalog (zdjęcia, opisy progów).
 * @returns {import('../lib/ticketRenderer.js').TicketData[]}
 */
export function orderTickets(order, vouchers) {
  return (order.items || []).flatMap((item) => {
    const v = vouchers.find((x) => x.id === item.voucherId);
    return (item.codes || []).map((entry) => ({
      code: entry.code,
      name: item.name,
      value: item.value,
      tier: tierText(v, item.value),
      image: v?.image,
      emoji: v?.emoji,
      validUntil: order.validUntil,
      buyer: order.customerName,
      orderId: order.id,
      status: ticketStatus(order, entry),
    }));
  });
}

/**
 * HTML jednego biletu: dane vouchera po lewej, kod QR na „odcinku” po prawej.
 * @param {import('../lib/ticketRenderer.js').TicketData} t
 * @returns {string}
 */
const ticketHtml = (t) => `<article class="ticket ${t.status !== 'active' ? 'inactive' : ''}">
  <div class="ticket-main">
    <div class="ticket-top"><span class="cat">Voucher podarunkowy</span>${statusBadge(t.status, CODE_STATUSES)}</div>
    <h3>${esc(t.name)}</h3>
    <div class="ticket-value">${pln(t.value)}</div>
    ${t.tier ? `<p class="ticket-tier">${esc(t.tier)}</p>` : ''}
    <dl class="ticket-meta">
      <div><dt>Kod</dt><dd class="mono">${esc(t.code)}</dd></div>
      <div><dt>Ważny do</dt><dd>${fmtDate(t.validUntil)}</dd></div>
      <div><dt>Właściciel</dt><dd>${esc(t.buyer)}</dd></div>
    </dl>
    <div class="ticket-actions">
      <button class="btn small" data-dl="pdf" data-code="${esc(t.code)}">⬇ PDF</button>
      <button class="btn small ghost" data-dl="png" data-code="${esc(t.code)}">⬇ PNG</button>
      <a class="btn small ghost" href="#/weryfikuj/${encodeURIComponent(t.code)}">Sprawdź ważność</a>
    </div>
  </div>
  <div class="ticket-stub">${qrSvg(verifyUrl(t.code), { label: 'Kod QR vouchera ' + t.code })}<span class="mono">${esc(t.code)}</span></div>
</article>`;

/**
 * Renderuje listę biletów.
 * @param {import('../lib/ticketRenderer.js').TicketData[]} tickets
 * @returns {string}
 */
export const ticketsHtml = (tickets) =>
  tickets.length ? `<div class="tickets">${tickets.map(ticketHtml).join('')}</div>` : '<p class="cat">Brak kodów voucherów.</p>';

/**
 * Podpina obsługę przycisków pobierania w danym kontenerze.
 * Moduł renderujący canvas/PDF ładowany jest dynamicznie dopiero przy pierwszym kliknięciu
 * (import()), dzięki czemu nie spowalnia pierwszego wyświetlenia strony.
 * @param {HTMLElement} root Kontener z biletami.
 * @param {import('../lib/ticketRenderer.js').TicketData[]} tickets
 */
export function bindTicketDownloads(root, tickets) {
  root.querySelectorAll('[data-dl]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const t = tickets.find((x) => x.code === btn.dataset.code);
      if (!t) return;
      const label = btn.textContent;
      btn.disabled = true;
      btn.textContent = 'Generuję…';
      try {
        const { downloadTicketPdf, downloadTicketPng } = await import('../lib/ticketRenderer.js');
        await (btn.dataset.dl === 'pdf' ? downloadTicketPdf(t) : downloadTicketPng(t));
      } catch (err) {
        console.error(err);
        alert('Nie udało się wygenerować pliku: ' + (err.message || err));
      } finally {
        btn.disabled = false;
        btn.textContent = label;
      }
    });
  });
}
