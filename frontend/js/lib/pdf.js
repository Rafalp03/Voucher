/**
 * @file pdf.js
 * @description Minimalny generator plików PDF (bez zewnętrznych bibliotek).
 * Tworzy jednostronicowy dokument PDF 1.4, na którym umieszczony jest obraz JPEG
 * (bilet wyrenderowany wcześniej na canvasie). Format PDF opisuje norma ISO 32000;
 * JPEG można osadzić bezpośrednio dzięki filtrowi /DCTDecode – nie trzeba go dekodować.
 *
 * Struktura pliku:
 *   1 0 obj  Catalog   – korzeń dokumentu
 *   2 0 obj  Pages     – lista stron
 *   3 0 obj  Page      – strona z rozmiarem (MediaBox) i zasobami
 *   4 0 obj  Contents  – polecenia rysowania: „narysuj obraz /Im0 na całej stronie”
 *   5 0 obj  XObject   – dane obrazu JPEG
 *   6 0 obj  Info      – metadane (tytuł, autor)
 *   xref + trailer     – tablica przesunięć bajtowych obiektów
 */

/**
 * Zamienia data URL (base64) na tablicę bajtów.
 * @param {string} dataUrl np. 'data:image/jpeg;base64,...'
 * @returns {Uint8Array}
 */
export function dataUrlToBytes(dataUrl) {
  const bin = atob(dataUrl.split(',')[1]);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Tworzy PDF z jednym obrazem JPEG rozciągniętym na całą stronę.
 * @param {Uint8Array} jpeg Bajty pliku JPEG.
 * @param {number} imgW Szerokość obrazu w pikselach.
 * @param {number} imgH Wysokość obrazu w pikselach.
 * @param {{pageW?:number, pageH?:number, title?:string}} [opts]
 *   Rozmiar strony w punktach (1 pt = 1/72 cala); domyślnie A4 poziomo (842 × 595 pt).
 * @returns {Blob} Plik PDF.
 */
export function jpegToPdf(jpeg, imgW, imgH, { pageW = 842, pageH = 595, title = 'Voucher' } = {}) {
  const enc = new TextEncoder();
  /** @type {Uint8Array[]} */
  const chunks = [];
  /** @type {number[]} */
  const offsets = [];
  let length = 0;
  const push = (part) => {
    const bytes = typeof part === 'string' ? enc.encode(part) : part;
    chunks.push(bytes);
    length += bytes.length;
  };
  /** Rozpoczyna obiekt nr n i zapamiętuje jego przesunięcie (potrzebne do xref). */
  const obj = (n, body) => {
    offsets[n] = length;
    push(`${n} 0 obj\n${body}\nendobj\n`);
  };
  // Tytuł w metadanych – tylko znaki ASCII (bez kodowania UTF-16 w PDF).
  const safeTitle = title.normalize('NFD').replace(/[^\x20-\x7e]/g, '').replace(/[()\\]/g, '');
  const content = `q ${pageW} 0 0 ${pageH} 0 0 cm /Im0 Do Q`; // macierz skalowania obrazu do strony

  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n'); // nagłówek + bajty binarne (wskazówka dla programów)
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  obj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R >>`);
  obj(4, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  offsets[5] = length;
  push(`5 0 obj\n<< /Type /XObject /Subtype /Image /Width ${imgW} /Height ${imgH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`);
  push(jpeg);
  push('\nendstream\nendobj\n');
  obj(6, `<< /Title (${safeTitle}) /Producer (VoucherShop) /CreationDate (D:${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}Z) >>`);

  // Tablica xref: każda pozycja ma dokładnie 20 bajtów (10 cyfr przesunięcia, 5 cyfr generacji).
  const xrefAt = length;
  let xref = `xref\n0 7\n0000000000 65535 f \n`;
  for (let n = 1; n <= 6; n++) xref += `${String(offsets[n]).padStart(10, '0')} 00000 n \n`;
  push(xref + `trailer\n<< /Size 7 /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`);
  return new Blob(chunks, { type: 'application/pdf' });
}

/**
 * Wymusza pobranie pliku przez przeglądarkę.
 * @param {Blob} blob Zawartość.
 * @param {string} filename Nazwa pliku.
 */
export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
