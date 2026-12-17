/* Copyright (c) 2026 Mehmet Emin Sezgin (szgn_emin) <m.e.sezgin04@gmail.com>. Lisans: PolyForm Noncommercial 1.0.0 — Kaynak kod açıktır; yazılı izin olmadan satılamaz, ticari amaçla kullanılamaz veya ücretli bir sisteme dahil edilemez. */
const fs = require('fs');
const data = JSON.parse(fs.readFileSync('c:/Users/emins/Downloads/osgb-tetkik-takip/global_data.json', 'utf8'));
const logo = data.settings?.companyLogo || '';
fs.mkdirSync('src/assets', { recursive: true });
fs.writeFileSync('src/assets/logoBase64.ts', `export const COMPANY_LOGO_BASE64 = "${logo}";`);
console.log('Logo extracted successfully.');
