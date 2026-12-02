/**
 * @file adminMock.js
 * @description Implementacja mock panelu administracyjnego: lista użytkowników,
 * reset hasła, lista wszystkich zamówień, zmiana statusu zamówienia, realizacja kodów.
 * Każda metoda najpierw sprawdza, czy zalogowany użytkownik ma rolę 'admin'
 * (odpowiednik middleware autoryzacji na serwerze – w API kod 403).
 */
import { ORDER_STATUSES } from '../config.js';
import { respond, fail } from './mockDb.js';
import { getUsers, setUsers, getOrders, setOrders, sessionUser, codeStatus } from './store.js';
import { publicUser, setPassword } from './authMock.js';

/**
 * Sprawdza uprawnienia administratora.
 * @returns {any|null} Rekord admina lub null, gdy brak uprawnień.
 */
const requireAdmin = () => {
  const u = sessionUser();
  return u && u.role === 'admin' ? u : null;
};

/** Odpowiedź 403 dla użytkownika bez roli admina. */
const forbidden = () => fail('Brak uprawnień administratora.', 403);

/**
 * Generuje czytelne hasło tymczasowe (12 znaków: litery, cyfry, znak specjalny).
 * Spełnia reguły walidacji rejestracji (litera + cyfra, min. 8 znaków).
 * @returns {string}
 */
export function generateTempPassword() {
  const letters = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ';
  const digits = '23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  const pick = (set, b) => set[b % set.length];
  const chars = [...bytes.slice(0, 8)].map((b) => pick(letters, b));
  chars.push(pick(digits, bytes[8]), pick(digits, bytes[9]), pick('!@#$%', bytes[10]), pick(digits, bytes[11]));
  return chars.join('');
}

export const adminMock = {
  /**
   * Odpowiednik GET /admin/users – wszyscy użytkownicy z liczbą zamówień.
   * @returns {Promise<any[]>}
   */
  listUsers() {
    if (!requireAdmin()) return forbidden();
    const orders = getOrders();
    const list = Object.values(getUsers()).map((u) => {
      const own = orders.filter((o) => o.userEmail === u.email);
      return { ...publicUser(u), orderCount: own.length, totalSpent: own.filter((o) => o.status !== 'cancelled').reduce((s, o) => s + o.total, 0) };
    });
    list.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    return respond(list);
  },

  /**
   * Odpowiednik POST /admin/users/:email/reset-password.
   * Gdy hasło nie zostanie podane, generowane jest hasło tymczasowe (zwracane jednorazowo).
   * Użytkownik musi zmienić hasło przy najbliższym logowaniu (mustChangePassword).
   * @param {string} email
   * @param {{password?:string}} [body]
   * @returns {Promise<{email:string, temporaryPassword:string, mustChangePassword:true}>}
   */
  async resetPassword(email, { password } = {}) {
    const admin = requireAdmin();
    if (!admin) return forbidden();
    const users = getUsers();
    const u = users[email];
    if (!u) return fail('Nie znaleziono użytkownika.', 404);
    if (u.email === admin.email) return fail('Własne hasło zmień w zakładce „Moje konto”.', 422);
    if (password !== undefined && (password.length < 8 || !/[a-zA-Z]/.test(password) || !/\d/.test(password)))
      return fail('Hasło: min. 8 znaków, w tym litera i cyfra.', 422);
    const temporaryPassword = password || generateTempPassword();
    await setPassword(u, temporaryPassword);
    u.mustChangePassword = true;
    u.passwordResetAt = new Date().toISOString();
    setUsers(users);
    return respond({ email, temporaryPassword, mustChangePassword: true });
  },

  /**
   * Odpowiednik GET /admin/orders – wszystkie zamówienia (najnowsze pierwsze).
   * Filtrowanie i sortowanie wykonuje widok; API może przyjmować te same parametry w query.
   * @returns {Promise<any[]>}
   */
  listOrders() {
    if (!requireAdmin()) return forbidden();
    return respond(getOrders());
  },

  /**
   * Odpowiednik PATCH /admin/orders/:id – zmiana statusu zamówienia.
   * @param {string} id
   * @param {string} status Jeden z kluczy ORDER_STATUSES.
   */
  updateOrderStatus(id, status) {
    if (!requireAdmin()) return forbidden();
    if (!ORDER_STATUSES[status]) return fail('Nieznany status.', 422);
    const orders = getOrders();
    const o = orders.find((x) => x.id === id);
    if (!o) return fail('Nie znaleziono zamówienia.', 404);
    o.status = status;
    o.updatedAt = new Date().toISOString();
    setOrders(orders);
    return respond(o);
  },

  /**
   * Odpowiednik POST /admin/voucher-codes/:code/redeem – oznacza kod jako wykorzystany.
   * Gdy wszystkie kody zamówienia są wykorzystane, zamówienie otrzymuje status „Zrealizowane”.
   * @param {string} code
   */
  redeemCode(code) {
    const admin = requireAdmin();
    if (!admin) return forbidden();
    const wanted = String(code || '').trim().toUpperCase();
    const orders = getOrders();
    for (const o of orders)
      for (const item of o.items)
        for (const entry of item.codes) {
          if (entry.code !== wanted) continue;
          const st = codeStatus(o, entry);
          if (st === 'used') return fail('Ten voucher został już wykorzystany.', 409);
          if (st !== 'active') return fail('Voucher jest nieważny (wygasł lub zamówienie anulowano).', 422);
          Object.assign(entry, { status: 'used', usedAt: new Date().toISOString(), redeemedBy: admin.email });
          if (o.items.every((i) => i.codes.every((c) => c.status === 'used'))) o.status = 'completed';
          setOrders(orders);
          return respond({ code: entry.code, status: 'used', usedAt: entry.usedAt, orderId: o.id });
        }
    return fail('Nie znaleziono vouchera o tym kodzie.', 404);
  },
};
