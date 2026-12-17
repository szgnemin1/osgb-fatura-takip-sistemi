/* Copyright (c) 2026 Mehmet Emin Sezgin (szgn_emin) <m.e.sezgin04@gmail.com>. Lisans: PolyForm Noncommercial 1.0.0 — Kaynak kod açıktır; yazılı izin olmadan satılamaz, ticari amaçla kullanılamaz veya ücretli bir sisteme dahil edilemez. */
/**
 * Türkçe karakter (İ/I/ı/i, Ş/ş, Ğ/ğ, Ü/ü, Ö/ö, Ç/ç) ve büyük/küçük harf duyarsız arama yardımcısı.
 * Örn: "SİLFA" kaydı "silfa", "SİLFA", "SILFA" veya "sılfa" aramalarının hepsinde bulunur.
 */
export function normalizeTrSearch(value: unknown): string {
  return String(value ?? '')
    .replace(/İ/g, 'i')
    .replace(/I/g, 'i')
    .replace(/ı/g, 'i')
    .replace(/Ğ/g, 'g')
    .replace(/ğ/g, 'g')
    .replace(/Ü/g, 'u')
    .replace(/ü/g, 'u')
    .replace(/Ş/g, 's')
    .replace(/ş/g, 's')
    .replace(/Ö/g, 'o')
    .replace(/ö/g, 'o')
    .replace(/Ç/g, 'c')
    .replace(/ç/g, 'c')
    .toLowerCase()
    .replace(/\u0307/g, '')
    .trim();
}

export function trIncludes(text: unknown, query: unknown): boolean {
  const q = normalizeTrSearch(query);
  if (!q) return true;
  return normalizeTrSearch(text).includes(q);
}
