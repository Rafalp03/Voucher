/**
 * @file changePassword.js
 * @description Zmiana hasła. Widok jest też wymuszany przez router po resecie hasła
 * przez administratora (flaga mustChangePassword) – do czasu zmiany inne trasy są niedostępne.
 */
import { authService } from '../api/authService.js';
import { formData, showErrors, isStrongPassword } from '../utils.js';
import { refreshHeader } from './header.js';

/**
 * Waliduje formularz zmiany hasła.
 * @param {Record<string,string>} d
 * @returns {string[]} Lista błędów.
 */
export function validatePasswordChange(d) {
  const err = [];
  if (!d.current) err.push('Podaj obecne (lub tymczasowe) hasło.');
  if (!isStrongPassword(d.pass)) err.push('Nowe hasło: min. 8 znaków, w tym litera i cyfra.');
  if (d.pass !== d.pass2) err.push('Hasła nie są identyczne.');
  return err;
}

/**
 * Renderuje formularz zmiany hasła.
 * @param {HTMLElement} app Kontener główny.
 * @returns {Promise<void>}
 */
export async function renderChangePassword(app) {
  const user = await authService.current();
  if (!user) {
    location.hash = '#/logowanie';
    return;
  }
  const forced = user.mustChangePassword;
  app.innerHTML = `<h1>Zmiana hasła</h1><form class="panel narrow" id="f" novalidate>
  ${forced ? '<div class="note">🔐 Administrator zresetował Twoje hasło. Ustaw nowe hasło, aby kontynuować.</div>' : ''}
  <label for="c-cur">${forced ? 'Hasło tymczasowe' : 'Obecne hasło'}</label><input id="c-cur" name="current" type="password" autocomplete="current-password" required>
  <label for="c-pass">Nowe hasło (min. 8 znaków, litera i cyfra)</label><input id="c-pass" name="pass" type="password" autocomplete="new-password" required>
  <label for="c-pass2">Powtórz nowe hasło</label><input id="c-pass2" name="pass2" type="password" autocomplete="new-password" required>
  <div id="err" class="error" role="alert"></div><br><button class="btn" style="width:100%">Zapisz nowe hasło</button>
  ${forced ? '<p><button type="button" class="btn small ghost" id="out">Wyloguj się</button></p>' : '<p><a href="#/konto" style="color:var(--p)">← Wróć do konta</a></p>'}</form>`;

  const out = document.getElementById('out');
  if (out)
    out.onclick = async () => {
      await authService.logout();
      await refreshHeader();
      location.hash = '#/';
    };

  document.getElementById('f').onsubmit = async (e) => {
    e.preventDefault();
    const d = formData(/** @type {HTMLFormElement} */ (e.target));
    const errors = validatePasswordChange(d);
    if (errors.length) return showErrors(errors);
    try {
      await authService.changePassword({ currentPassword: d.current, newPassword: d.pass });
      await refreshHeader();
      app.innerHTML = `<div class="panel success"><div class="big">✅</div><h1>Hasło zmienione</h1><p>Od teraz loguj się nowym hasłem.</p><a class="btn" href="#/konto">Przejdź do konta</a></div>`;
    } catch (err) {
      showErrors([err.message]);
    }
  };
}
