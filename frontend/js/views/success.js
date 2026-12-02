/**
 * @file success.js
 * @description Ekran potwierdzenia złożenia zamówienia wraz z biletami (kody QR)
 * do pobrania jako PDF lub PNG.
 */
import { ordersService } from '../api/ordersService.js';
import { vouchersService } from '../api/vouchersService.js';
import { pln, esc, fmtDateTime, fmtDate } from '../utils.js';
import { orderTickets, ticketsHtml, bindTicketDownloads } from './tickets.js';

/**
 * Renderuje podsumowanie ostatniego zamówienia.
 * @param {HTMLElement} app Kontener główny.
 * @returns {Promise<void>}
 */
export async function renderSuccess(app) {
  let o;
  try {
    o = await ordersService.getById();
  } catch {
    location.hash = '#/';
    return;
  }
  const vouchers = await vouchersService.getAll();
  const tickets = orderTickets(o, vouchers);
  app.innerHTML = `<div class="panel success"><div class="big">🎉</div><h1>Dziękujemy za zamówienie!</h1>
  <p>Numer zamówienia: <strong>${esc(o.id)}</strong></p><p class="cat">${fmtDateTime(o.createdAt)} · ${o.paymentMethod === 'blik' ? 'BLIK' : 'Karta'} (demo)</p>
  <p>Vouchery wyślemy na adres <strong>${esc(o.email)}</strong> (symulacja). Możesz je też pobrać poniżej.</p>
  <div style="text-align:left">${o.items.map((i) => `<div class="row" style="justify-content:space-between"><span>${esc(i.name)} (${pln(i.value)}) × ${i.qty}</span><span>${pln(i.value * i.qty)}</span></div>`).join('')}
  <div class="total"><span>Zapłacono</span><span>${pln(o.total)}</span></div></div></div>
  <section class="tickets-section"><h2 class="section-title">🎟️ Twoje vouchery (${tickets.length})</h2>
  <p class="cat">Każdy voucher ma unikalny kod i kod QR · ważne do ${fmtDate(o.validUntil)}</p>
  ${ticketsHtml(tickets)}
  <div style="text-align:center;margin-top:24px"><a class="btn ghost" href="#/">Wróć do katalogu</a></div></section>`;
  bindTicketDownloads(app, tickets);
}
