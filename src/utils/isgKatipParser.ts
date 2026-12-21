/* Copyright (c) 2026 Mehmet Emin Sezgin (szgn_emin) <m.e.sezgin04@gmail.com>. Lisans: PolyForm Noncommercial 1.0.0 — Kaynak kod açıktır; yazılı izin olmadan satılamaz, ticari amaçla kullanılamaz veya ücretli bir sisteme dahil edilemez. */

export interface IsgKatipColumns {
  headerRowIdx: number;
  idColIdx: number;
  nameColIdx: number;
  sgkColIdx: number;
  countColIdx: number;
  dangerColIdx: number;
  statusColIdx: number;
  approvalColIdx: number;
  taxColIdx: number;
  addressColIdx: number;
  extraColIdx: number;
}

export interface AggregatedIsgRow {
  groupKey: string;
  name: string;
  sgk: string;
  cleanSgk: string;
  count: number;
  danger: string;
  tax: string;
  address: string;
  extra: number;
  rowCount: number;
  maxCountForDanger: number;
}

export interface AggregateIsgKatipResult {
  items: AggregatedIsgRow[];
  skippedInactiveCount: number;
}

export const cleanSgk = (val?: any): string => {
  if (val === null || val === undefined) return '';
  const str = String(val).trim();
  if (!str) return '';
  // Bilimsel gösterim (örn: 4.41000101150887E+25) hassasiyet kayıplıdır; hatalı SGK üretmek yerine boş döndür
  if (/^\d+(?:[.,]\d+)?e\+\d+$/i.test(str)) return '';
  return str.replace(/\D/g, '').trim();
};

export const normalizeTrLower = (val?: any): string => {
  if (val === null || val === undefined) return '';
  return String(val)
    .replace(/İ/g, 'i')
    .replace(/I/g, 'ı')
    .toLowerCase()
    .replace(/\u0307/g, '')
    .replace(/\s+/g, ' ')
    .trim();
};

export const normalizeTrUpperKey = (val?: any): string => {
  if (val === null || val === undefined) return '';
  return String(val)
    .replace(/İ/g, 'I')
    .replace(/i/g, 'I')
    .replace(/ı/g, 'I')
    .replace(/Ğ/g, 'G')
    .replace(/ğ/g, 'G')
    .replace(/Ü/g, 'U')
    .replace(/ü/g, 'U')
    .replace(/Ş/g, 'S')
    .replace(/ş/g, 'S')
    .replace(/Ö/g, 'O')
    .replace(/ö/g, 'O')
    .replace(/Ç/g, 'C')
    .replace(/ç/g, 'C')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
};

export const isActiveContractRow = (statusText?: any, approvalText?: any): boolean => {
  const status = normalizeTrLower(statusText);
  const approval = normalizeTrLower(approvalText);

  if (status && /(sonlan|iptal|pasif|fesih|feshedil|fesh|askı|aski|sona er|bitti)/.test(status)) {
    return false;
  }
  if (approval && /(red|iptal|onaylanmadı|onaylanmadi)/.test(approval)) {
    return false;
  }
  return true;
};

const parseEmployeeCount = (val: any): number => {
  if (typeof val === 'number' && Number.isFinite(val)) {
    return val >= 0 ? Math.floor(val) : NaN;
  }
  const str = String(val ?? '').trim();
  if (!str) return NaN;
  if (/^-\s*\d/.test(str)) return NaN;
  const match = str.match(/(\d+(?:[.,]\d+)?)/);
  if (!match) return NaN;
  let numStr = match[1];
  if (/^\d{1,3}(\.\d{3})+$/.test(numStr)) {
    numStr = numStr.replace(/\./g, '');
  } else if (/^\d{1,3}(,\d{3})+$/.test(numStr)) {
    numStr = numStr.replace(/,/g, '');
  } else {
    numStr = numStr.replace(',', '.');
  }
  const n = Number(numStr);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : NaN;
};

const parseExtraAmount = (val: any): number => {
  if (typeof val === 'number' && Number.isFinite(val)) {
    return val > 0 ? val : 0;
  }
  const raw = String(val ?? '').trim();
  if (!raw) return 0;
  if (/^[^0-9]*-\s*\d/.test(raw)) return 0;
  let cleaned = raw.replace(/[^0-9.,]/g, '');
  if (!cleaned) return 0;
  // Hem nokta hem virgül varsa son ayırıcıyı ondalık kabul et (örn: 1.250,50 -> 1250.50)
  if (cleaned.includes('.') && cleaned.includes(',')) {
    if (cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')) {
      cleaned = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      cleaned = cleaned.replace(/,/g, '');
    }
  } else if (cleaned.includes('.')) {
    if (/^\d{1,3}(\.\d{3})+$/.test(cleaned)) {
      cleaned = cleaned.replace(/\./g, '');
    }
  } else if (cleaned.includes(',')) {
    if (/^\d{1,3}(,\d{3})+$/.test(cleaned)) {
      cleaned = cleaned.replace(/,/g, '');
    } else {
      cleaned = cleaned.replace(',', '.');
    }
  }
  const n = Number(cleaned);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

export const detectIsgKatipColumns = (rawData: any[][]): IsgKatipColumns => {
  const empty: IsgKatipColumns = {
    headerRowIdx: -1,
    idColIdx: -1,
    nameColIdx: -1,
    sgkColIdx: -1,
    countColIdx: -1,
    dangerColIdx: -1,
    statusColIdx: -1,
    approvalColIdx: -1,
    taxColIdx: -1,
    addressColIdx: -1,
    extraColIdx: -1,
  };

  if (!Array.isArray(rawData) || rawData.length === 0) return empty;

  const maxScan = Math.min(15, rawData.length);
  for (let i = 0; i < maxScan; i++) {
    const row = rawData[i];
    if (!Array.isArray(row) || row.length === 0) continue;

    let idColIdx = -1;
    let nameColIdx = -1;
    let nameIsHizmetAlan = false;
    let sgkColIdx = -1;
    let sgkIsHizmetAlan = false;
    let countColIdx = -1;
    let countIsHizmetAlan = false;
    let dangerColIdx = -1;
    let dangerIsHizmetAlan = false;
    let statusColIdx = -1;
    let approvalColIdx = -1;
    let taxColIdx = -1;
    let taxIsHizmetAlan = false;
    let addressColIdx = -1;
    let addressIsHizmetAlan = false;
    let extraColIdx = -1;

    for (let j = 0; j < row.length; j++) {
      const cell = normalizeTrLower(row[j]);
      if (!cell) continue;

      const isVeren = cell.includes('veren');
      const isHizmetAlan = cell.includes('hizmet alan') || cell.includes('alan işyeri') || cell.includes('alan isyeri');

      if (cell.includes('firma id') || cell.includes('firma ıd')) {
        idColIdx = j;
      }

      // Hizmet Veren (OSGB) sütunları kesinlikle atlanır
      if (!isVeren) {
        if (
          /(unvan|ünvan|firma adı|firma adi|şirket adı|sirket adi|işyeri adı|isyeri adi|müşteri|musteri)/.test(cell) &&
          !/(adres|tel|mail|e-posta|tarih|süre|sure|sektör|sektor|kod|\bno\b)/.test(cell)
        ) {
          if (isHizmetAlan || !nameIsHizmetAlan) {
            if (nameColIdx === -1 || isHizmetAlan) {
              nameColIdx = j;
              if (isHizmetAlan) nameIsHizmetAlan = true;
            }
          }
        }

        if (
          /(sgk|detsis|detsıs|sicil)/.test(cell) &&
          !/(tehlike|sınıf|sinif|tarih|süre|sure)/.test(cell)
        ) {
          if (isHizmetAlan || !sgkIsHizmetAlan) {
            if (sgkColIdx === -1 || isHizmetAlan) {
              sgkColIdx = j;
              if (isHizmetAlan) sgkIsHizmetAlan = true;
            }
          }
        }

        if (
          (/(çalışan|calisan|personel)/.test(cell) || (/(sayı|sayi)/.test(cell) && !/(sözleşme|sozlesme)/.test(cell))) &&
          !/(görevlendirilen|gorevlendirilen|\btc\b|t\.c|kimlik|\bno\b|kod|tel|vergi|\bil\b|ilçe|ilce|ad soyad|onaylayan|tanımlayan|tanimlayan|sonlandıran|sonlandiran|plaka|sertifika)/.test(cell)
        ) {
          if (isHizmetAlan || !countIsHizmetAlan) {
            if (countColIdx === -1 || isHizmetAlan) {
              countColIdx = j;
              if (isHizmetAlan) countIsHizmetAlan = true;
            }
          }
        }

        if (/(tehlike|sınıf|sinif|hazard)/.test(cell) && !/(tarih|süre|sure|saat|kod)/.test(cell)) {
          if (isHizmetAlan || !dangerIsHizmetAlan) {
            if (dangerColIdx === -1 || isHizmetAlan) {
              dangerColIdx = j;
              if (isHizmetAlan) dangerIsHizmetAlan = true;
            }
          }
        }

        if (/(vergi|v\.n|vkn|tckn)/.test(cell) && !/(görevlendirilen|gorevlendirilen|tarih|süre|sure|daire|dairesi)/.test(cell)) {
          if (isHizmetAlan || !taxIsHizmetAlan) {
            if (taxColIdx === -1 || isHizmetAlan) {
              taxColIdx = j;
              if (isHizmetAlan) taxIsHizmetAlan = true;
            }
          }
        }

        if (cell.includes('adres') && !/(mail|e-posta|eposta|web)/.test(cell)) {
          if (isHizmetAlan || !addressIsHizmetAlan) {
            if (addressColIdx === -1 || isHizmetAlan) {
              addressColIdx = j;
              if (isHizmetAlan) addressIsHizmetAlan = true;
            }
          }
        }
      }

      if (/(statü|statu|sözleşme durum|sozlesme durum)/.test(cell) && !cell.includes('onay')) {
        if (statusColIdx === -1) statusColIdx = j;
      }

      if (cell.includes('onay durum')) {
        if (approvalColIdx === -1) approvalColIdx = j;
      }

      if (/(ekstra|ek tutar|ilave tutar)/.test(cell) && !/(açıklama|aciklama|not|oran)/.test(cell)) {
        if (extraColIdx === -1) extraColIdx = j;
      }
    }

    const hasNameAndCount = nameColIdx !== -1 && countColIdx !== -1 && nameColIdx !== countColIdx;
    const hasNameAndSgk = nameColIdx !== -1 && sgkColIdx !== -1 && nameColIdx !== sgkColIdx;
    if (hasNameAndCount || idColIdx !== -1 || hasNameAndSgk) {
      return {
        headerRowIdx: i,
        idColIdx,
        nameColIdx,
        sgkColIdx,
        countColIdx,
        dangerColIdx,
        statusColIdx,
        approvalColIdx,
        taxColIdx,
        addressColIdx,
        extraColIdx,
      };
    }
  }

  return empty;
};

export const mapDangerClass = (rawDanger?: any): string => {
  const lower = normalizeTrLower(rawDanger);
  if (!lower) return '';
  if (lower.includes('çok') || lower.includes('cok')) return 'Çok Tehlikeli';
  if (lower.includes('az')) return 'Az Tehlikeli';
  if (lower.includes('tehlike')) return 'Tehlikeli';
  return '';
};

export const aggregateIsgKatipRows = (
  rawData: any[][],
  cols: IsgKatipColumns
): AggregateIsgKatipResult => {
  if (!cols || cols.headerRowIdx === -1 || cols.nameColIdx === -1) {
    return { items: [], skippedInactiveCount: 0 };
  }

  const map = new Map<string, AggregatedIsgRow>();
  let skippedInactiveCount = 0;

  for (let i = cols.headerRowIdx + 1; i < rawData.length; i++) {
    const row = rawData[i];
    if (!Array.isArray(row) || row.length === 0) continue;

    const statusVal = cols.statusColIdx !== -1 ? row[cols.statusColIdx] : '';
    const approvalVal = cols.approvalColIdx !== -1 ? row[cols.approvalColIdx] : '';
    if (!isActiveContractRow(statusVal, approvalVal)) {
      skippedInactiveCount++;
      continue;
    }

    const rawName = String(row[cols.nameColIdx] ?? '').replace(/\s+/g, ' ').trim();
    if (!rawName || rawName.length < 2) continue;

    const rawSgk = cols.sgkColIdx !== -1 ? String(row[cols.sgkColIdx] ?? '').trim() : '';
    const cSgk = cleanSgk(rawSgk);
    const parsedCount = cols.countColIdx !== -1 ? parseEmployeeCount(row[cols.countColIdx]) : 0;
    const rawCount = Number.isNaN(parsedCount) ? 0 : parsedCount;
    const rawDanger = cols.dangerColIdx !== -1 ? String(row[cols.dangerColIdx] ?? '').trim() : '';
    const rawTax = cols.taxColIdx !== -1 ? String(row[cols.taxColIdx] ?? '').trim() : '';
    const rawAddress = cols.addressColIdx !== -1 ? String(row[cols.addressColIdx] ?? '').trim() : '';
    const rawExtra = cols.extraColIdx !== -1 ? parseExtraAmount(row[cols.extraColIdx]) : 0;

    // Aynı SGK altında birden fazla sözleşme (İGU / Hekim / DSP) varsa tek satırda birleştir
    const groupKey = cSgk.length >= 5 ? `SGK_${cSgk}` : `NAME_${normalizeTrUpperKey(rawName)}`;

    const existing = map.get(groupKey);
    if (!existing) {
      map.set(groupKey, {
        groupKey,
        name: rawName,
        sgk: rawSgk,
        cleanSgk: cSgk,
        count: rawCount,
        danger: rawDanger,
        tax: rawTax,
        address: rawAddress,
        extra: rawExtra,
        rowCount: 1,
        maxCountForDanger: rawCount,
      });
    } else {
      existing.rowCount++;
      // Aynı SGK için çalışan sayısı TOPLANMAZ; 0/boş satır geçerli sayıyı ezmesin diye Math.max alınır
      if (rawCount > existing.count) {
        existing.count = rawCount;
      }
      if (rawExtra > existing.extra) {
        existing.extra = rawExtra;
      }
      if (!existing.danger && rawDanger) {
        existing.danger = rawDanger;
      } else if (rawCount > existing.maxCountForDanger && rawDanger) {
        existing.danger = rawDanger;
        existing.name = rawName;
      }
      if (rawCount > existing.maxCountForDanger) {
        existing.maxCountForDanger = rawCount;
      }
      if (!existing.tax && rawTax) existing.tax = rawTax;
      if (!existing.address && rawAddress) existing.address = rawAddress;
      if (!existing.sgk && rawSgk) existing.sgk = rawSgk;
      if (!existing.cleanSgk && cSgk) existing.cleanSgk = cSgk;
    }
  }

  return {
    items: Array.from(map.values()),
    skippedInactiveCount,
  };
};
