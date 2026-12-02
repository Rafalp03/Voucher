/**
 * @file ordersMock.js
 * @description Implementacja mock zamówień. Wszystkie zamówienia (wszystkich użytkowników
 * i gości) trafiają do jednej tabeli ORDERS (store.js) – dzięki temu widzi je panel admina.
 * Historia konta to zamówienia z polem userEmail równym e-mailowi zalogowanego użytkownika.
 * Identyfikator ostatniego zamówienia z tej przeglądarki jest w LAST_ORDER (ekran sukcesu).
 */
import { STORAGE_KEYS } from '../config.js';
import { read, write, respond, fail } from './mockDb.js';
import { getOrders, setOrders, buildOrder, takenCodes, sessionUser, findCode, codeStatus } from './store.js';

/**
 * Maskuje nazwisko kupującego w publicznej weryfikacji (np. „Anna N.”).
 * @param {string} name
 * @returns {string}
 */
const maskName = (name) => {
  const [first = '', last = ''] = String(name || '').trim().split(/\s+/);
  return last ? `${first} ${last[0]}.` : first;
};

export const ordersMock = {
  /**
   * Odpowiednik POST /orders. Serwer (tu: mock) sam wylicza ceny i sumę
   * na podstawie katalogu – klient przesyła tylko identyfikatory i ilości.
   * Każda kupiona sztuka otrzymuje unikalny kod vouchera (VS-XXXX-XXXX).
   * @param {{customerName:string,email:string,paymentMethod:'card'|'blik',items:{voucherId:string,value:number,qty:number}[]}} payload
   * @returns {Promise<any>} Utworzone zamówienie.
   */
  create(payload) {
    if (!payload.items?.length) return fail('Koszyk jest pusty.', 422);
    const orders = getOrders();
    const user = sessionUser();
    const order = buildOrder({ ...payload, userEmail: user ? user.email : null, status: 'paid' }, takenCodes());
    orders.unshift(order);
    setOrders(orders);
    write(STORAGE_KEYS.LAST_ORDER, { id: order.id });
    return respond(order);
  },

  /** Odpowiednik GET /orders – zamówienia zalogowanego użytkownika (najnowsze pierwsze). */
  listMine() {
    const user = sessionUser();
    if (!user) return fail('Wymagane logowanie.', 401);
    return respond(getOrders().filter((o) => o.userEmail === user.email));
  },

  /**
   * Odpowiednik GET /orders/:id. Bez identyfikatora zwraca ostatnie zamówienie z tej przeglądarki.
   * @param {string} [id]
   */
  getById(id) {
    const wanted = id || read(STORAGE_KEYS.LAST_ORDER, null)?.id;
    const o = wanted && getOrders().find((x) => x.id === wanted);
    return o ? respond(o) : fail('Nie znaleziono zamówienia.', 404);
  },

  /**
   * Odpowiednik GET /voucher-codes/:code – publiczna weryfikacja kodu (np. po zeskanowaniu QR).
   * Zwraca tylko dane potrzebne do realizacji; nazwisko kupującego jest maskowane.
   * @param {string} code
   */
  verifyCode(code) {
    const found = findCode(code);
    if (!found) return fail('Nie znaleziono vouchera o tym kodzie.', 404);
    const { order, item, entry } = found;
    return respond({
      code: entry.code,
      voucherId: item.voucherId,
      voucherName: item.name,
      value: item.value,
      status: codeStatus(order, entry),
      usedAt: entry.usedAt,
      validUntil: order.validUntil,
      buyerName: maskName(order.customerName),
    });
  },
};
