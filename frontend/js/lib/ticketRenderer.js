/**
 * @file ticketRenderer.js
 * @description Rysowanie biletu-vouchera na elemencie <canvas> oraz eksport do PNG i PDF.
 * Bilet zawiera: logo, zdjęcie i nazwę vouchera, wartość, opis progu, kod, datę ważności,
 * imię kupującego oraz kod QR prowadzący do strony weryfikacji (#/weryfikuj/<kod>).
 */
import { drawQr } from './qr.js';
import { jpegToPdf, dataUrlToBytes, downloadBlob } from './pdf.js';
import { pln, verifyUrl, fmtDate } from '../utils.js';

/**
 * Dane potrzebne do narysowania biletu.
 * @typedef {Object} TicketData
 * @property {string} code         Kod vouchera (VS-XXXX-XXXX).
 * @property {string} name         Nazwa vouchera.
 * @property {number} value        Wartość w PLN.
 * @property {string} [tier]       Opis tego, co obejmuje próg cenowy.
 * @property {string} [image]      Ścieżka do zdjęcia vouchera.
 * @property {string} [emoji]      Emoji – gdy brak zdjęcia.
 * @property {string} validUntil   Data ważności (ISO).
 * @property {string} buyer        Imię i nazwisko kupującego.
 * @property {string} orderId      Numer zamówienia.
 * @property {string} [status]     'active' | 'used' | 'expired' | 'cancelled'.
 */

/** Wymiary biletu w pikselach (proporcje ~ 2,5 : 1, jak bilet na wydarzenie). */
const W = 1600;
const H = 640;
/** Szerokość części głównej (na lewo od perforacji). */
const STUB_X = 1150;

/**
 * Wczytuje obraz; przy błędzie zwraca null (bilet narysuje się bez zdjęcia).
 * @param {string} src
 * @returns {Promise<HTMLImageElement|null>}
 */
const loadImage = (src) =>
  new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });

/** Czeka na fonty strony (Poppins/Inter), ale nie dłużej niż 1,5 s. */
const fontsReady = () =>
  Promise.race([
    Promise.all(['700 60px Poppins', '600 28px Inter', '800 30px Poppins'].map((f) => document.fonts.load(f))).catch(() => null),
    new Promise((r) => setTimeout(r, 1500)),
  ]);

/** Ścieżka prostokąta z zaokrąglonymi rogami. */
function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

/**
 * Łamie tekst na linie mieszczące się w zadanej szerokości.
 * @param {CanvasRenderingContext2D} ctx
 * @param {string} text
 * @param {number} maxW Maks. szerokość linii (px).
 * @param {number} maxLines Maks. liczba linii (ostatnia skracana wielokropkiem).
 * @returns {string[]}
 */
function wrap(ctx, text, maxW, maxLines) {
  const words = String(text || '').split(/\s+/);
  const lines = [];
  let line = '';
  for (const w of words) {
    const test = line ? line + ' ' + w : w;
    if (ctx.measureText(test).width > maxW && line) {
      lines.push(line);
      line = w;
    } else line = test;
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    lines.length = maxLines;
    while (ctx.measureText(lines[maxLines - 1] + '…').width > maxW) lines[maxLines - 1] = lines[maxLines - 1].slice(0, -1);
    lines[maxLines - 1] += '…';
  }
  return lines;
}

/**
 * Rysuje obraz przycięty tak, aby wypełnił prostokąt (odpowiednik CSS object-fit: cover).
 */
function drawCover(ctx, img, x, y, w, h) {
  const s = Math.max(w / img.width, h / img.height);
  const sw = w / s;
  const sh = h / s;
  ctx.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, x, y, w, h);
}

/**
 * Renderuje bilet na nowym canvasie (tło przezroczyste, wycięcia perforacji).
 * @param {TicketData} t
 * @returns {Promise<HTMLCanvasElement>}
 */
export async function renderTicketCanvas(t) {
  await fontsReady();
  const [photo, logo] = await Promise.all([t.image ? loadImage(t.image) : null, loadImage('logo.svg')]);
  const cv = Object.assign(document.createElement('canvas'), { width: W, height: H });
  const ctx = cv.getContext('2d');

  // 1. Tło biletu – ciemny gradient jak w interfejsie sklepu.
  ctx.save();
  roundRect(ctx, 0, 0, W, H, 40);
  ctx.clip();
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#24123f');
  bg.addColorStop(0.6, '#1a0f30');
  bg.addColorStop(1, '#120a22');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  // Poświata w kolorze akcentu.
  const glow = ctx.createRadialGradient(900, 0, 10, 900, 0, 520);
  glow.addColorStop(0, 'rgba(233,78,138,.35)');
  glow.addColorStop(1, 'rgba(233,78,138,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  // 2. Zdjęcie vouchera po lewej (z przyciemnieniem ku prawej krawędzi).
  const PW = 380;
  if (photo) drawCover(ctx, photo, 0, 0, PW, H);
  else {
    const g = ctx.createLinearGradient(0, 0, PW, H);
    g.addColorStop(0, '#ff8a5b');
    g.addColorStop(1, '#7b5cff');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, PW, H);
    ctx.font = '160px serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(t.emoji || '🎁', PW / 2, H / 2);
  }
  const fade = ctx.createLinearGradient(PW - 160, 0, PW, 0);
  fade.addColorStop(0, 'rgba(26,15,48,0)');
  fade.addColorStop(1, 'rgba(26,15,48,1)');
  ctx.fillStyle = fade;
  ctx.fillRect(PW - 160, 0, 160, H);

  // Pasek z gradientem marki u góry.
  const brand = ctx.createLinearGradient(0, 0, W, 0);
  brand.addColorStop(0, '#ff8a5b');
  brand.addColorStop(0.55, '#e94e8a');
  brand.addColorStop(1, '#7b5cff');
  ctx.fillStyle = brand;
  ctx.fillRect(0, 0, W, 12);

  // 3. Część główna: logo, nazwa, wartość, opis, pola z danymi.
  const X = PW + 30;
  const maxW = STUB_X - X - 50;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  if (logo) ctx.drawImage(logo, X, 46, 58, 58);
  ctx.fillStyle = '#fff';
  ctx.font = '600 32px Poppins, Inter, sans-serif';
  ctx.fillText('Voucher', X + 72, 88);
  const vw = ctx.measureText('Voucher').width;
  ctx.fillStyle = brand;
  ctx.font = '800 32px Poppins, Inter, sans-serif';
  ctx.fillText('Shop', X + 72 + vw, 88);

  ctx.fillStyle = '#c9c4dc';
  ctx.font = '600 20px Inter, sans-serif';
  ctx.fillText('VOUCHER PODARUNKOWY', X, 160);

  ctx.fillStyle = '#fff';
  ctx.font = '700 58px Poppins, Inter, sans-serif';
  const nameLines = wrap(ctx, t.name, maxW, 2);
  nameLines.forEach((l, i) => ctx.fillText(l, X, 222 + i * 64));
  let y = 222 + (nameLines.length - 1) * 64 + 70;

  ctx.fillStyle = '#ffb3cf';
  ctx.font = '800 50px Poppins, Inter, sans-serif';
  ctx.fillText(pln(t.value), X, y);
  y += 42;

  if (t.tier) {
    ctx.fillStyle = '#ddd8ee';
    ctx.font = '400 22px Inter, sans-serif';
    wrap(ctx, t.tier, maxW, 2).forEach((l, i) => ctx.fillText(l, X, y + i * 30));
  }

  // Pola informacyjne w dolnej części.
  const fields = [
    ['KOD', t.code],
    ['WAŻNY DO', fmtDate(t.validUntil)],
    ['WŁAŚCICIEL', t.buyer],
  ];
  const colW = maxW / 3;
  fields.forEach(([label, value], i) => {
    const fx = X + i * colW;
    ctx.fillStyle = '#a9a3c2';
    ctx.font = '600 17px Inter, sans-serif';
    ctx.fillText(label, fx, H - 92);
    ctx.fillStyle = '#fff';
    ctx.font = i === 0 ? '700 26px ui-monospace, Menlo, Consolas, monospace' : '600 25px Inter, sans-serif';
    ctx.fillText(wrap(ctx, value, colW - 16, 1)[0] || '', fx, H - 56);
  });
  ctx.fillStyle = '#8f88aa';
  ctx.font = '400 16px Inter, sans-serif';
  ctx.fillText(`Zamówienie ${t.orderId} · jeden kod = jedna realizacja`, X, H - 22);

  // 4. Odcinek kontrolny z kodem QR (jasne tło).
  ctx.fillStyle = '#f7f4ff';
  ctx.fillRect(STUB_X, 0, W - STUB_X, H);
  ctx.fillStyle = brand;
  ctx.fillRect(STUB_X, 0, W - STUB_X, 12);
  const qrSize = 340;
  const qx = STUB_X + (W - STUB_X - qrSize) / 2;
  drawQr(ctx, verifyUrl(t.code), qx, 92, qrSize, 2);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#140b26';
  ctx.font = '700 30px ui-monospace, Menlo, Consolas, monospace';
  ctx.fillText(t.code, STUB_X + (W - STUB_X) / 2, 480);
  ctx.fillStyle = '#5b5375';
  ctx.font = '500 19px Inter, sans-serif';
  ctx.fillText('Zeskanuj kod, aby zweryfikować voucher', STUB_X + (W - STUB_X) / 2, 520);
  ctx.fillText('lub podaj kod u partnera.', STUB_X + (W - STUB_X) / 2, 546);

  // 5. Pieczątka dla voucherów nieważnych.
  const stamp = { used: 'WYKORZYSTANY', cancelled: 'UNIEWAŻNIONY', expired: 'WYGASŁ' }[t.status];
  if (stamp) {
    ctx.save();
    ctx.translate(STUB_X / 2 + 190, H / 2);
    ctx.rotate(-0.22);
    ctx.strokeStyle = 'rgba(255,110,110,.9)';
    ctx.fillStyle = 'rgba(255,110,110,.9)';
    ctx.lineWidth = 8;
    ctx.font = '800 76px Poppins, Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const sw = ctx.measureText(stamp).width + 60;
    roundRect(ctx, -sw / 2, -60, sw, 120, 18);
    ctx.stroke();
    ctx.fillText(stamp, 0, 4);
    ctx.restore();
  }
  ctx.restore();

  // 6. Perforacja: przerywana linia + półokrągłe wycięcia (przezroczyste).
  ctx.strokeStyle = 'rgba(120,100,170,.6)';
  ctx.setLineDash([14, 12]);
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(STUB_X, 40);
  ctx.lineTo(STUB_X, H - 40);
  ctx.stroke();
  ctx.globalCompositeOperation = 'destination-out';
  [0, H].forEach((cy) => {
    ctx.beginPath();
    ctx.arc(STUB_X, cy, 30, 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.globalCompositeOperation = 'source-over';
  return cv;
}

/**
 * Nazwa pliku do pobrania, np. „voucher-VS-AB2C-D3EF.png”.
 * @param {TicketData} t
 * @param {string} ext
 */
const fileName = (t, ext) => `voucher-${t.code}.${ext}`;

/**
 * Pobiera bilet jako PNG (z przezroczystymi wycięciami).
 * @param {TicketData} t
 * @returns {Promise<void>}
 */
export async function downloadTicketPng(t) {
  const cv = await renderTicketCanvas(t);
  const blob = await new Promise((r) => cv.toBlob(r, 'image/png'));
  downloadBlob(blob, fileName(t, 'png'));
}

/**
 * Pobiera bilet jako PDF (A4 poziomo, gotowy do druku): nagłówek, bilet, instrukcja realizacji.
 * Strona jest rysowana na canvasie (polskie znaki bez osadzania fontów), a następnie
 * zapisywana jako JPEG wewnątrz pliku PDF (zob. lib/pdf.js).
 * @param {TicketData} t
 * @returns {Promise<void>}
 */
export async function downloadTicketPdf(t) {
  const ticket = await renderTicketCanvas(t);
  // A4 poziomo przy ~150 DPI: 1754 × 1240 px.
  const PW = 1754;
  const PH = 1240;
  const page = Object.assign(document.createElement('canvas'), { width: PW, height: PH });
  const ctx = page.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, PW, PH);

  ctx.fillStyle = '#140b26';
  ctx.font = '700 46px Poppins, Inter, sans-serif';
  ctx.fillText('Twój voucher VoucherShop', 77, 130);
  ctx.fillStyle = '#5b5375';
  ctx.font = '400 24px Inter, sans-serif';
  ctx.fillText(`Zamówienie ${t.orderId} · wygenerowano ${fmtDate(new Date().toISOString())}`, 77, 176);

  ctx.drawImage(ticket, 77, 230, 1600, 640);

  const tips = [
    'Jak zrealizować voucher?',
    '1. Umów termin u partnera i pokaż ten bilet (wydruk lub ekran telefonu).',
    '2. Partner skanuje kod QR lub wpisuje kod ręcznie na stronie weryfikacji.',
    `3. Voucher jest ważny do ${fmtDate(t.validUntil)} i może zostać wykorzystany jeden raz.`,
  ];
  tips.forEach((line, i) => {
    ctx.fillStyle = i ? '#3b3452' : '#140b26';
    ctx.font = i ? '400 26px Inter, sans-serif' : '700 30px Poppins, Inter, sans-serif';
    ctx.fillText(line, 77, 950 + i * 46);
  });
  ctx.fillStyle = '#8f88aa';
  ctx.font = '400 20px Inter, sans-serif';
  ctx.fillText('Wersja demonstracyjna (projekt studencki) – voucher nie ma wartości handlowej.', 77, PH - 50);

  const jpeg = dataUrlToBytes(page.toDataURL('image/jpeg', 0.92));
  downloadBlob(jpegToPdf(jpeg, PW, PH, { title: `Voucher ${t.code}` }), fileName(t, 'pdf'));
}
