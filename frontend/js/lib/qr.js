/**
 * @file qr.js
 * @description Cienka nakładka na bibliotekę qrcode-generator (MIT, js/vendor/).
 * Udostępnia macierz modułów kodu QR oraz dwa sposoby rysowania:
 * jako SVG (widok na stronie) i na canvasie (bilet PNG/PDF).
 */
import qrcode from '../vendor/qrcode-generator.min.mjs';

/**
 * Koduje tekst do macierzy QR.
 * Poziom korekcji błędów 'M' (~15%) – kod pozostaje czytelny nawet po lekkim zabrudzeniu wydruku.
 * @param {string} text Treść (np. adres strony weryfikacji).
 * @returns {{size:number, isDark:(row:number,col:number)=>boolean}}
 */
export function qrMatrix(text) {
  const qr = qrcode(0, 'M'); // 0 = automatyczny dobór wielkości (wersji) kodu
  qr.addData(text);
  qr.make();
  return { size: qr.getModuleCount(), isDark: (r, c) => qr.isDark(r, c) };
}

/**
 * Zwraca kod QR jako znacznik SVG (skalowalny, ostry na każdym ekranie).
 * Ciemne moduły łączone są w jedną ścieżkę – mniej elementów DOM.
 * @param {string} text Treść kodu.
 * @param {{margin?:number, label?:string}} [opts] Margines (w modułach) i opis dla czytników ekranu.
 * @returns {string} Fragment HTML.
 */
export function qrSvg(text, { margin = 2, label = 'Kod QR' } = {}) {
  const { size, isDark } = qrMatrix(text);
  const total = size + margin * 2;
  let d = '';
  for (let r = 0; r < size; r++)
    for (let c = 0; c < size; c++) if (isDark(r, c)) d += `M${c + margin} ${r + margin}h1v1h-1z`;
  return `<svg class="qr" viewBox="0 0 ${total} ${total}" role="img" aria-label="${label.replace(/"/g, '')}" shape-rendering="crispEdges" xmlns="http://www.w3.org/2000/svg"><rect width="${total}" height="${total}" fill="#fff"/><path d="${d}" fill="#140b26"/></svg>`;
}

/**
 * Rysuje kod QR na canvasie (białe tło + ciemne moduły).
 * @param {CanvasRenderingContext2D} ctx
 * @param {string} text Treść kodu.
 * @param {number} x Lewy górny róg (px).
 * @param {number} y
 * @param {number} px Bok kwadratu (px), łącznie z marginesem.
 * @param {number} [margin=2] Margines w modułach (tzw. quiet zone).
 */
export function drawQr(ctx, text, x, y, px, margin = 2) {
  const { size, isDark } = qrMatrix(text);
  const cell = px / (size + margin * 2);
  ctx.fillStyle = '#fff';
  ctx.fillRect(x, y, px, px);
  ctx.fillStyle = '#140b26';
  for (let r = 0; r < size; r++)
    for (let c = 0; c < size; c++)
      // +0.5 px zakładki usuwa cienkie szczeliny między modułami przy skalowaniu
      if (isDark(r, c)) ctx.fillRect(x + (c + margin) * cell, y + (r + margin) * cell, cell + 0.5, cell + 0.5);
}
