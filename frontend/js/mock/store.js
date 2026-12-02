/**
 * @file store.js
 * @description Wspólne „tabele” trybu mock: użytkownicy (USERS) i zamówienia (ORDERS).
 * Moduł odpowiada również za:
 *  - konto administratora demo (zawsze obecne),
 *  - jednorazowe dane demonstracyjne (przykładowi klienci i zamówienia),
 *  - migrację danych zapisanych przez starsze wersje aplikacji
 *    (zamówienia trzymane wcześniej tylko w users[email].orders / LAST_ORDER),
 *  - generowanie unikalnych kodów voucherów (VS-XXXX-XXXX).
 * W docelowym systemie te zadania wykonuje backend i baza danych (zob. docs/schema.sql).
 */
import { STORAGE_KEYS, VOUCHER_VALIDITY_MONTHS } from '../config.js';
import { read, write } from './mockDb.js';
import { VOUCHERS } from './data.js';

/**
 * Konto administratora demo. Hasło „Admin123!” NIE jest zapisane jawnie –
 * poniżej jest wyłącznie sól i wcześniej policzony skrót SHA-256(sól + hasło).
 */
const DEMO_ADMIN = {
  name: 'Administrator',
  email: 'admin@voucher.pl',
  role: 'admin',
  salt: 'a1d4c0ffee5eed00a1d4c0ffee5eed00',
  hash: 'cfb3458242c793cfc349dc20b05c14ca4d51355a07685bce2eaf03e1cbe58c0a',
  createdAt: '2026-10-01T08:00:00.000Z',
};

/** Przykładowi klienci (hasło obu kont: „Demo1234”), aby panel admina nie był pusty. */
const DEMO_USERS = [
  { name: 'Anna Nowak', email: 'anna@example.com', role: 'user', salt: 'b2e5d1aa0f1e2d3cb2e5d1aa0f1e2d3c',
    hash: '59fac4f1c2dc83c0f335c2f0bb023f6e3a1bdfdca753a48577a2dd934451aa34', createdAt: '2026-10-12T15:20:00.000Z' },
  { name: 'Piotr Wiśniewski', email: 'piotr@example.com', role: 'user', salt: 'c3f6e2bb1a2b3c4dc3f6e2bb1a2b3c4d',
    hash: 'ec3e685d2442221840d887a9ee62432a0c8ed94f0b674c84433fb898fb09f6a8', createdAt: '2026-10-20T09:05:00.000Z' },
];

/** Przykładowe zamówienia: [userEmail|null, imię, e-mail, metoda, status, data, pozycje]. */
const DEMO_ORDERS = [
  ['anna@example.com', 'Anna Nowak', 'anna@example.com', 'blik', 'completed', '2026-10-14T18:42:00.000Z', [['spa', 250, 1]]],
  ['piotr@example.com', 'Piotr Wiśniewski', 'piotr@example.com', 'card', 'paid', '2026-11-02T11:10:00.000Z', [['skok', 799, 1], ['kawa', 120, 2]]],
  [null, 'Kasia Zielińska', 'kasia.z@example.com', 'card', 'cancelled', '2026-11-08T20:03:00.000Z', [['kolacja', 300, 1]]],
  ['anna@example.com', 'Anna Nowak', 'anna@example.com', 'card', 'paid', '2026-11-21T09:30:00.000Z', [['kino', 100, 2], ['ksiazki', 150, 1]]],
];

// ---------------------------------------------------------------------------
// Kody voucherów
// ---------------------------------------------------------------------------

/** Alfabet kodów – bez znaków łatwych do pomylenia (0/O, 1/I/L). */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/**
 * Losuje kod w formacie VS-XXXX-XXXX przy użyciu kryptograficznego generatora liczb losowych.
 * @param {Set<string>} [taken] Kody już istniejące (gwarancja unikalności).
 * @returns {string}
 */
export function generateVoucherCode(taken = new Set()) {
  let code;
  do {
    const bytes = crypto.getRandomValues(new Uint8Array(8));
    const chars = [...bytes].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
    code = `VS-${chars.slice(0, 4)}-${chars.slice(4)}`;
  } while (taken.has(code));
  taken.add(code);
  return code;
}

/**
 * Data ważności vouchera: data zakupu + VOUCHER_VALIDITY_MONTHS.
 * @param {string} createdAt Data zamówienia (ISO).
 * @returns {string} Data ISO.
 */
export function validityDate(createdAt) {
  const d = new Date(createdAt);
  d.setMonth(d.getMonth() + VOUCHER_VALIDITY_MONTHS);
  return d.toISOString();
}

/** @param {any[]} orders @returns {Set<string>} Wszystkie użyte już kody. */
const allCodes = (orders) => new Set(orders.flatMap((o) => (o.items || []).flatMap((i) => (i.codes || []).map((c) => c.code))));

/**
 * Uzupełnia brakujące pola zamówienia (starsze wersje aplikacji ich nie zapisywały):
 * status, data ważności, kody voucherów – po jednym na każdą sztukę pozycji.
 * @param {any} order Zamówienie (modyfikowane w miejscu).
 * @param {Set<string>} taken Zbiór zajętych kodów.
 * @returns {boolean} true, jeśli cokolwiek zmieniono.
 */
export function normalizeOrder(order, taken) {
  let changed = false;
  if (!order.status) (order.status = 'paid'), (changed = true);
  if (!order.createdAt) (order.createdAt = new Date().toISOString()), (changed = true);
  if (!order.validUntil) (order.validUntil = validityDate(order.createdAt)), (changed = true);
  if (order.userEmail === undefined) (order.userEmail = null), (changed = true);
  if (!Array.isArray(order.items)) (order.items = []), (changed = true);
  for (const item of order.items) {
    item.codes ||= [];
    while (item.codes.length < (item.qty || 1)) {
      item.codes.push({ code: generateVoucherCode(taken), status: 'active', usedAt: null });
      changed = true;
    }
  }
  return changed;
}

/**
 * Tworzy pełny rekord zamówienia na podstawie pozycji (wspólne dla zakupu i danych demo).
 * Nazwy i ceny pochodzą z katalogu – jak na serwerze.
 * @param {{userEmail:string|null, customerName:string, email:string, paymentMethod:string, status?:string, createdAt?:string,
 *          items:{voucherId:string,value:number,qty:number}[]}} data
 * @param {Set<string>} taken Zajęte kody.
 * @returns {any} Zamówienie.
 */
export function buildOrder(data, taken) {
  const createdAt = data.createdAt || new Date().toISOString();
  const items = data.items.map((i) => {
    const v = VOUCHERS.find((x) => x.id === i.voucherId);
    return { voucherId: i.voucherId, name: v ? v.name : i.voucherId, value: i.value, qty: i.qty, codes: [] };
  });
  const order = {
    // Numer zamówienia: znacznik czasu w base36 + 2 losowe znaki (bez kolizji przy szybkich zakupach).
    id: 'VS-' + new Date(createdAt).getTime().toString(36).toUpperCase() + generateVoucherCode().slice(3, 5),
    userEmail: data.userEmail,
    customerName: data.customerName,
    email: data.email,
    paymentMethod: data.paymentMethod,
    status: data.status || 'paid',
    items,
    total: items.reduce((s, i) => s + i.value * i.qty, 0),
    createdAt,
    validUntil: validityDate(createdAt),
  };
  normalizeOrder(order, taken);
  return order;
}

// ---------------------------------------------------------------------------
// Tabela USERS
// ---------------------------------------------------------------------------

/**
 * Zwraca wszystkich użytkowników ({ [email]: user }). Przy okazji dba o to,
 * aby istniało konto administratora demo, a stare rekordy miały pole role.
 * @returns {Record<string, any>}
 */
export function getUsers() {
  const users = read(STORAGE_KEYS.USERS, {});
  let changed = false;
  if (!users[DEMO_ADMIN.email]) (users[DEMO_ADMIN.email] = { ...DEMO_ADMIN }), (changed = true);
  for (const u of Object.values(users)) if (!u.role) (u.role = 'user'), (changed = true);
  if (changed) write(STORAGE_KEYS.USERS, users);
  return users;
}

/** @param {Record<string, any>} users */
export const setUsers = (users) => write(STORAGE_KEYS.USERS, users);

/** @returns {any|null} Rekord zalogowanego użytkownika (na podstawie sesji). */
export function sessionUser() {
  const email = localStorage.getItem(STORAGE_KEYS.SESSION);
  return email ? getUsers()[email] || null : null;
}

// ---------------------------------------------------------------------------
// Tabela ORDERS
// ---------------------------------------------------------------------------

/**
 * Jednorazowa migracja: przed wprowadzeniem panelu admina zamówienia były zapisywane
 * tylko w historii konta (users[email].orders) i w LAST_ORDER. Zbieramy je do jednej tablicy.
 * @returns {any[]}
 */
function migrateLegacyOrders() {
  const users = getUsers();
  const orders = [];
  const seen = new Set();
  for (const u of Object.values(users)) {
    for (const o of u.orders || []) {
      if (!o?.id || seen.has(o.id)) continue;
      seen.add(o.id);
      orders.push({ ...o, userEmail: u.email });
    }
    delete u.orders; // historia jest teraz liczona z globalnej tabeli
  }
  setUsers(users);
  const last = read(STORAGE_KEYS.LAST_ORDER, null);
  if (last?.id && !seen.has(last.id)) orders.push({ ...last, userEmail: null });
  return orders;
}

/**
 * Zwraca wszystkie zamówienia (najnowsze pierwsze). Przy pierwszym wywołaniu
 * wykonuje migrację i dodaje dane demonstracyjne.
 * @returns {any[]}
 */
export function getOrders() {
  let orders = read(STORAGE_KEYS.ORDERS, null);
  let changed = false;
  if (!Array.isArray(orders)) (orders = migrateLegacyOrders()), (changed = true);
  const taken = allCodes(orders);
  if (!localStorage.getItem(STORAGE_KEYS.SEED)) {
    const users = getUsers();
    DEMO_USERS.forEach((u) => (users[u.email] ||= { ...u }));
    setUsers(users);
    for (const [userEmail, customerName, email, paymentMethod, status, createdAt, items] of DEMO_ORDERS) {
      const o = buildOrder({ userEmail, customerName, email, paymentMethod, status, createdAt,
        items: items.map(([voucherId, value, qty]) => ({ voucherId, value, qty })) }, taken);
      // W zrealizowanym zamówieniu demo wszystkie kody są już wykorzystane.
      if (status === 'completed') o.items.forEach((i) => i.codes.forEach((c) => Object.assign(c, { status: 'used', usedAt: '2026-10-30T12:00:00.000Z' })));
      orders.push(o);
    }
    localStorage.setItem(STORAGE_KEYS.SEED, '1');
    changed = true;
  }
  for (const o of orders) if (normalizeOrder(o, taken)) changed = true;
  orders.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  if (changed) setOrders(orders);
  return orders;
}

/** @param {any[]} orders */
export const setOrders = (orders) => write(STORAGE_KEYS.ORDERS, orders);

/** @returns {Set<string>} Zajęte kody (do generowania nowych). */
export const takenCodes = () => allCodes(getOrders());

/**
 * Wyszukuje kod vouchera we wszystkich zamówieniach.
 * @param {string} code
 * @returns {{order:any, item:any, entry:any}|null}
 */
export function findCode(code) {
  const wanted = String(code || '').trim().toUpperCase();
  for (const order of getOrders())
    for (const item of order.items)
      for (const entry of item.codes) if (entry.code === wanted) return { order, item, entry };
  return null;
}

/**
 * Wylicza bieżący status kodu z uwzględnieniem statusu zamówienia i daty ważności.
 * @param {any} order
 * @param {any} entry
 * @returns {'active'|'used'|'expired'|'cancelled'}
 */
export function codeStatus(order, entry) {
  if (order.status === 'cancelled' || order.status === 'refunded') return 'cancelled';
  if (entry.status === 'used') return 'used';
  if (new Date(order.validUntil) < new Date()) return 'expired';
  return 'active';
}
