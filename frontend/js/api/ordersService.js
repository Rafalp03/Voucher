/**
 * @file ordersService.js
 * @description Serwis zamówień: złożenie zamówienia, historia użytkownika, szczegóły,
 * publiczna weryfikacja kodu vouchera (strona po zeskanowaniu QR).
 */
import { USE_MOCK, STORAGE_KEYS } from '../config.js';
import { api, ApiError } from './apiClient.js';
import { ordersMock } from '../mock/ordersMock.js';

/**
 * Implementacja REST (zob. docs/API.md, sekcja „Zamówienia”).
 * Numer ostatniego zamówienia jest zapamiętywany, bo ekran sukcesu
 * wywołuje getById() bez parametru (jak w mocku).
 */
const restImpl = {
  async create(payload) {
    const order = await api.post('/orders', payload);
    localStorage.setItem(STORAGE_KEYS.LAST_ORDER_ID, order.id);
    return order;
  },
  listMine: () => api.get('/orders'),
  getById(id) {
    const orderId = id || localStorage.getItem(STORAGE_KEYS.LAST_ORDER_ID);
    if (!orderId) return Promise.reject(new ApiError('Nie znaleziono zamówienia.', 404));
    return api.get(`/orders/${encodeURIComponent(orderId)}`);
  },
  verifyCode: (code) => api.get(`/voucher-codes/${encodeURIComponent(code)}`),
};

const impl = USE_MOCK ? ordersMock : restImpl;

export const ordersService = {
  /**
   * Składa zamówienie. Płatność jest symulowana – do API nie są wysyłane dane karty.
   * @param {{customerName:string,email:string,paymentMethod:'card'|'blik',items:{voucherId:string,value:number,qty:number}[]}} payload
   * @returns {Promise<any>} Utworzone zamówienie.
   */
  create: (payload) => impl.create(payload),
  /** @returns {Promise<any[]>} Zamówienia zalogowanego użytkownika. */
  listMine: () => impl.listMine(),
  /** @param {string} [id] @returns {Promise<any>} Zamówienie. */
  getById: (id) => impl.getById(id),
  /**
   * Sprawdza ważność kodu vouchera (bez logowania).
   * @param {string} code np. 'K7QM-2XPA-9HTD' (w trybie mock: 'VS-AB2C-D3EF')
   * @returns {Promise<{code:string,voucherName:string,value:number,status:'active'|'used'|'expired'|'cancelled',usedAt:string|null,validUntil:string,buyerName:string}>}
   */
  verifyCode: (code) => impl.verifyCode(code),
};
