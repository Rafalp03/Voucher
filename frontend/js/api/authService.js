/**
 * @file authService.js
 * @description Serwis uwierzytelniania: rejestracja, logowanie, wylogowanie, profil, zmiana hasła.
 * Przechowuje token (JWT w trybie API) i buforuje dane bieżącego użytkownika.
 */
import { USE_MOCK } from '../config.js';
import { api, setToken, getToken } from './apiClient.js';
import { authMock } from '../mock/authMock.js';

/** Implementacja REST (zob. docs/API.md, sekcja „Uwierzytelnianie”). */
const restImpl = {
  register: (data) => api.post('/auth/register', data),
  login: (data) => api.post('/auth/login', data),
  logout: () => api.post('/auth/logout', {}).catch(() => null),
  changePassword: (data) => api.post('/auth/change-password', data),
  me: () =>
    getToken()
      ? api.get('/users/me').catch((err) => {
          // Token wygasł, został unieważniony lub hasło zresetował administrator – usuwamy go.
          if (err.status === 401) setToken(null);
          return null;
        })
      : Promise.resolve(null),
};

const impl = USE_MOCK ? authMock : restImpl;

/**
 * Profil użytkownika zwracany przez API.
 * @typedef {{name:string,email:string,role:'customer'|'user'|'admin',createdAt:string|null,mustChangePassword:boolean}} User
 */

/** Bufor profilu – unika ponownego pytania serwera przy każdym renderze nagłówka. */
let currentUser;

export const authService = {
  /**
   * Rejestruje nowe konto i loguje użytkownika.
   * @param {{name:string,email:string,password:string}} data
   * @returns {Promise<User>}
   */
  async register(data) {
    const { token, user } = await impl.register(data);
    setToken(token);
    return (currentUser = user);
  },

  /**
   * Loguje użytkownika.
   * @param {{email:string,password:string}} data
   * @returns {Promise<User>}
   */
  async login(data) {
    const { token, user } = await impl.login(data);
    setToken(token);
    return (currentUser = user);
  },

  /**
   * Zmienia hasło zalogowanego użytkownika (także wymuszona zmiana po resecie przez admina).
   * @param {{currentPassword:string,newPassword:string}} data
   * @returns {Promise<User>} Zaktualizowany profil.
   */
  async changePassword(data) {
    return (currentUser = await impl.changePassword(data));
  },

  /**
   * Czy zalogowany użytkownik jest administratorem.
   * @returns {Promise<boolean>}
   */
  async isAdmin() {
    return (await this.current())?.role === 'admin';
  },

  /** Wylogowuje i czyści token. @returns {Promise<void>} */
  async logout() {
    await impl.logout();
    setToken(null);
    currentUser = null;
  },

  /**
   * Zwraca zalogowanego użytkownika lub null (z bufora, jeśli dostępny).
   * @returns {Promise<User|null>}
   */
  async current() {
    if (currentUser === undefined) currentUser = await impl.me();
    return currentUser;
  },
};
