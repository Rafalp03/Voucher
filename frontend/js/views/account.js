/**
 * @file account.js
 * @description Widok profilu użytkownika: dane konta, historia zamówień z biletami (QR),
 * zmiana hasła, wylogowanie.
 */
import { authService } from '../api/authService.js';
import { ordersService } from '../api/ordersService.js';
import { vouchersService } from '../api/vouchersService.js';
import { ORDER_STATUSES } from '../config.js';
import { pln, esc, fmtDateTime, fmtDate, statusBadge, DEMO_NOTE } from '../utils.js';
import { updateUserLink } from './header.js';
import { orderTickets, ticketsHtml, bindTicketDownloads } from './tickets.js';

/**
 * Renderuje pojedyncze zamówienie z historii; vouchery są w rozwijanej sekcji <details>.
 * @param {any} o Zamówienie.
 * @param {import('../lib/ticketRenderer.js').TicketData[]} tickets Bilety tego zamówienia.
 * @returns {string}
 */
const orderRow = (o, tickets) =>
  `<div class="order"><div class="row" style="justify-content:space-between"><strong>${esc(o.id)}</strong><span class="cat">${fmtDateTime(o.createdAt)}</span>${statusBadge(o.status, ORDER_STATUSES)}</div>
  ${o.items.map((i) => `<div>${esc(i.name)} (${pln(i.value)}) × ${i.qty}</div>`).join('')}<div class="total"><span>Razem</span><span>${pln(o.total)}</span></div>
  <details class="order-tickets"><summary>🎟️ Pokaż vouchery z kodem QR (${tickets.length}) · ważne do ${fmtDate(o.validUntil)}</summary>${ticketsHtml(tickets)}</details></div>`;

/**
 * Renderuje profil. Niezalogowany użytkownik trafia na stronę logowania.
 * @param {HTMLElement} app Kontener główny.
 * @returns {Promise<void>}
 */
export async function renderAccount(app) {
  const user = await authService.current();
  if (!user) {
    location.hash = '#/logowanie';
    return;
  }
  const [orders, vouchers] = await Promise.all([ordersService.listMine().catch(() => []), vouchersService.getAll()]);
  const ticketsByOrder = orders.map((o) => orderTickets(o, vouchers));
  app.innerHTML = `<h1>Moje konto</h1><div class="panel">${DEMO_NOTE}<p><strong>Imię:</strong> ${esc(user.name)}<br><strong>E-mail:</strong> ${esc(user.email)}<br>
  <strong>Rola:</strong> ${user.role === 'admin' ? 'Administrator' : 'Klient'}${user.createdAt ? `<br><strong>Konto od:</strong> ${fmtDate(user.createdAt)}` : ''}</p>
  <div class="row">${user.role === 'admin' ? '<a class="btn small" href="#/admin">🛠️ Panel admina</a>' : ''}<a class="btn small ghost" href="#/zmiana-hasla">🔑 Zmień hasło</a><button class="btn small ghost" id="out">Wyloguj się</button></div>
  <h3>Historia zamówień</h3>${orders.length ? orders.map((o, i) => orderRow(o, ticketsByOrder[i])).join('') : '<p class="cat">Brak zamówień.</p>'}</div>`;

  bindTicketDownloads(app, ticketsByOrder.flat());
  document.getElementById('out').onclick = async () => {
    await authService.logout();
    await updateUserLink();
    location.hash = '#/';
  };
}
