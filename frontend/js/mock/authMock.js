/**
 * @file authMock.js
 * @description Implementacja mock uwierzytelniania. Użytkownicy są przechowywani
 * w localStorage jako obiekt { [email]: user } (zob. store.js). Hasło NIE jest zapisywane jawnie –
 * przechowywany jest skrót SHA-256(sól + hasło) oraz losowa sól.
 * Rekord użytkownika: { name, email, role: 'user'|'admin', salt, hash, createdAt, mustChangePassword? }.
 */
import { STORAGE_KEYS } from '../config.js';
import { respond, fail } from './mockDb.js';
import { getUsers, setUsers, sessionUser } from './store.js';
import { sha256, randomHex } from '../utils.js';

// Ponowny eksport – inne moduły mock importowały te funkcje z authMock.
export { getUsers, setUsers };

/**
 * Zwraca publiczny profil (bez soli i skrótu hasła) – tak, jak zwracałoby go API.
 * @param {any} u Rekord użytkownika.
 * @returns {{name:string,email:string,role:'user'|'admin',createdAt:string|null,mustChangePassword:boolean}}
 */
export const publicUser = (u) => ({
  name: u.name,
  email: u.email,
  role: u.role === 'admin' ? 'admin' : 'user',
  createdAt: u.createdAt || null,
  mustChangePassword: !!u.mustChangePassword,
});

/**
 * Ustawia nowe hasło w rekordzie użytkownika (nowa sól + skrót).
 * @param {any} u Rekord użytkownika (modyfikowany w miejscu).
 * @param {string} password Nowe hasło.
 * @returns {Promise<void>}
 */
export async function setPassword(u, password) {
  u.salt = randomHex();
  u.hash = await sha256(u.salt + password);
}

export const authMock = {
  /**
   * Odpowiednik POST /auth/register. Po rejestracji użytkownik jest od razu zalogowany.
   * Nowe konto zawsze otrzymuje rolę 'user' – rolę admina nadaje się wyłącznie w bazie.
   * @param {{name:string,email:string,password:string}} data
   */
  async register({ name, email, password }) {
    const users = getUsers();
    if (users[email]) return fail('Konto z tym e-mailem już istnieje.', 409);
    const u = { name, email, role: 'user', createdAt: new Date().toISOString() };
    await setPassword(u, password);
    users[email] = u;
    setUsers(users);
    localStorage.setItem(STORAGE_KEYS.SESSION, email);
    return respond({ token: 'mock-' + email, user: publicUser(u) });
  },

  /**
   * Odpowiednik POST /auth/login. Porównuje skrót podanego hasła z zapisanym.
   * @param {{email:string,password:string}} data
   */
  async login({ email, password }) {
    const u = getUsers()[email];
    // Ten sam komunikat dla złego e-maila i hasła – nie zdradzamy, które konto istnieje.
    if (!u || u.hash !== (await sha256(u.salt + password))) return fail('Nieprawidłowy e-mail lub hasło.', 401);
    localStorage.setItem(STORAGE_KEYS.SESSION, email);
    return respond({ token: 'mock-' + email, user: publicUser(u) });
  },

  /**
   * Odpowiednik POST /auth/change-password. Wymaga podania obecnego hasła
   * (np. tymczasowego, nadanego przez administratora). Zdejmuje flagę mustChangePassword.
   * @param {{currentPassword:string,newPassword:string}} data
   */
  async changePassword({ currentPassword, newPassword }) {
    const users = getUsers();
    const me = sessionUser();
    const u = me && users[me.email];
    if (!u) return fail('Wymagane logowanie.', 401);
    if (u.hash !== (await sha256(u.salt + currentPassword))) return fail('Obecne hasło jest nieprawidłowe.', 422);
    if (currentPassword === newPassword) return fail('Nowe hasło musi różnić się od obecnego.', 422);
    await setPassword(u, newPassword);
    u.mustChangePassword = false;
    setUsers(users);
    return respond(publicUser(u));
  },

  /** Odpowiednik POST /auth/logout. @returns {Promise<void>} */
  logout() {
    localStorage.removeItem(STORAGE_KEYS.SESSION);
    return respond(undefined);
  },

  /** Odpowiednik GET /users/me – profil zalogowanego użytkownika lub null. */
  me() {
    const u = sessionUser();
    return respond(u ? publicUser(u) : null);
  },
};
