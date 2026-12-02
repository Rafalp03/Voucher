/**
 * @file adminService.js
 * @description Serwis panelu administracyjnego. Wszystkie endpointy wymagają tokenu
 * użytkownika z rolą 'admin' (serwer zwraca 403 dla pozostałych).
 */
import { USE_MOCK } from '../config.js';
import { api } from './apiClient.js';
import { adminMock } from '../mock/adminMock.js';

/** Implementacja REST (zob. docs/API.md, sekcja „Panel administracyjny”). */
const restImpl = {
  listUsers: () => api.get('/admin/users'),
  resetPassword: (email, body) => api.post(`/admin/users/${encodeURIComponent(email)}/reset-password`, body),
  listOrders: () => api.get('/admin/orders'),
  updateOrderStatus: (id, status) => api.patch(`/admin/orders/${encodeURIComponent(id)}`, { status }),
  redeemCode: (code) => api.post(`/admin/voucher-codes/${encodeURIComponent(code)}/redeem`, {}),
};

const impl = USE_MOCK ? adminMock : restImpl;

export const adminService = {
  /**
   * Lista wszystkich użytkowników z liczbą zamówień.
   * @returns {Promise<{name:string,email:string,role:string,createdAt:string|null,mustChangePassword:boolean,orderCount:number,totalSpent:number}[]>}
   */
  listUsers: () => impl.listUsers(),

  /**
   * Resetuje hasło użytkownika. Bez podanego hasła serwer generuje hasło tymczasowe.
   * @param {string} email Identyfikator użytkownika (w API: id lub e-mail).
   * @param {{password?:string}} [body]
   * @returns {Promise<{email:string,temporaryPassword:string,mustChangePassword:boolean}>}
   */
  resetPassword: (email, body = {}) => impl.resetPassword(email, body),

  /** @returns {Promise<any[]>} Wszystkie zamówienia wszystkich użytkowników. */
  listOrders: () => impl.listOrders(),

  /**
   * Zmienia status zamówienia.
   * @param {string} id Numer zamówienia.
   * @param {'pending'|'paid'|'completed'|'cancelled'|'refunded'} status
   * @returns {Promise<any>} Zaktualizowane zamówienie.
   */
  updateOrderStatus: (id, status) => impl.updateOrderStatus(id, status),

  /**
   * Oznacza kod vouchera jako wykorzystany (realizacja u partnera).
   * @param {string} code
   * @returns {Promise<{code:string,status:'used',usedAt:string,orderId:string}>}
   */
  redeemCode: (code) => impl.redeemCode(code),
};
