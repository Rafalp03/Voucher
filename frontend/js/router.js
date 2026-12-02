/**
 * @file router.js
 * @description Prosty router oparty o hash URL (#/...). Hash działa na GitHub Pages
 * bez konfiguracji serwera (brak przeładowań i błędów 404 dla podstron).
 */
import { renderCatalog } from './views/catalog.js';
import { renderDetail } from './views/detail.js';
import { renderCart } from './views/cart.js';
import { renderPayment } from './views/payment.js';
import { renderSuccess } from './views/success.js';
import { renderLogin } from './views/login.js';
import { renderRegister } from './views/register.js';
import { renderAccount } from './views/account.js';
import { renderNotFound } from './views/notFound.js';
import { renderAdmin } from './views/admin.js';
import { renderVerify } from './views/verify.js';
import { renderChangePassword } from './views/changePassword.js';
import { refreshHeader } from './views/header.js';
import { authService } from './api/authService.js';

/**
 * Tablica tras: pierwszy segment hasha → funkcja renderująca.
 * Kolejne segmenty trafiają do parametrów (np. #/voucher/spa → { id: 'spa' },
 * #/admin/zamowienia → { id: 'zamowienia' }, #/weryfikuj/VS-AB2C-D3EF → { id: 'VS-AB2C-D3EF' }).
 * @type {Record<string,(app:HTMLElement, params:{id?:string})=>unknown>}
 */
const routes = {
  '': renderCatalog,
  voucher: renderDetail,
  koszyk: renderCart,
  platnosc: renderPayment,
  sukces: renderSuccess,
  logowanie: renderLogin,
  rejestracja: renderRegister,
  konto: renderAccount,
  'zmiana-hasla': renderChangePassword,
  weryfikuj: renderVerify,
  admin: renderAdmin,
};

/**
 * Trasy wymagające roli administratora (guard). Ochrona po stronie klienta poprawia UX,
 * ale nie zastępuje autoryzacji na serwerze – API i tak sprawdza rolę (403).
 * @type {Set<string>}
 */
const ADMIN_ROUTES = new Set(['admin']);

/**
 * Sprawdza uprawnienia przed wyświetleniem widoku.
 * @param {string} name Nazwa trasy.
 * @returns {Promise<string|null>} Hash przekierowania lub null, gdy dostęp jest dozwolony.
 */
export async function guard(name) {
  const user = await authService.current();
  // Po resecie hasła przez admina użytkownik musi najpierw ustawić własne hasło.
  if (user?.mustChangePassword && name !== 'zmiana-hasla') return '#/zmiana-hasla';
  if (ADMIN_ROUTES.has(name)) {
    if (!user) return '#/logowanie';
    if (user.role !== 'admin') return '#/brak-dostepu';
  }
  return null;
}

/**
 * Rozkłada hash na nazwę trasy i parametry.
 * @param {string} hash np. '#/voucher/spa'
 * @returns {{name:string, params:{id?:string}}}
 */
export function parseHash(hash) {
  const [name = '', id] = (hash || '#/').replace(/^#\/?/, '').split('/');
  return { name, params: { id } };
}

/**
 * Renderuje widok odpowiadający bieżącemu adresowi.
 * @param {HTMLElement} app Kontener główny.
 * @returns {Promise<void>}
 */
export async function navigate(app) {
  const { name, params } = parseHash(location.hash);
  window.scrollTo(0, 0);
  const view = routes[name] || renderNotFound;
  try {
    const redirect = await guard(name);
    if (redirect === '#/brak-dostepu') {
      app.innerHTML = `<div class="panel empty">⛔ Ta strona jest dostępna tylko dla administratora. <a href="#/" style="color:var(--p)">Wróć do katalogu</a></div>`;
      await refreshHeader();
      return;
    }
    if (redirect) {
      location.hash = redirect; // zdarzenie hashchange wywoła navigate() ponownie
      return;
    }
    await view(app, params);
  } catch (err) {
    console.error(err);
    app.innerHTML = `<div class="panel empty">Wystąpił błąd: ${String(err.message || err)}</div>`;
  }
  await refreshHeader();
}

/**
 * Uruchamia router: nasłuch zmian hasha i pierwszy render.
 * Hash „#katalog” (kotwica CTA) jest ignorowany, aby nie przerywać przewijania.
 * @param {HTMLElement} app
 */
export function startRouter(app) {
  window.addEventListener('hashchange', () => {
    if (!location.hash.startsWith('#/') && location.hash) return;
    navigate(app);
  });
  navigate(app);
}
