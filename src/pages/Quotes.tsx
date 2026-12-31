/* Copyright (c) 2026 Mehmet Emin Sezgin (szgn_emin) <m.e.sezgin04@gmail.com>. Lisans: PolyForm Noncommercial 1.0.0 — Kaynak kod açıktır; yazılı izin olmadan satılamaz, ticari amaçla kullanılamaz veya ücretli bir sisteme dahil edilemez. */
import React, { useState, useEffect, useRef } from 'react';
import { db } from '../services/db';
import { trIncludes } from '../utils/turkishSearch';
import { Firm, PricingModel, GlobalSettings } from '../types';
import {
  FileSignature, Search, Download, Settings, X, Save, CheckCircle,
  Clock, Filter, Send, Mail, MessageSquare, Loader2, FolderArchive, AlertCircle, ShieldAlert
} from 'lucide-react';
import { WaAntiBanModal } from '../components/WaAntiBanModal';
import { COMPANY_LOGO_BASE64 } from '../assets/logoBase64';
import ReactQuill from 'react-quill';
import 'react-quill/dist/quill.snow.css';
import { toPng } from 'html-to-image';

let cachedArialBase64: string | null = null;
const loadArialBase64 = async (): Promise<string> => {
  if (!cachedArialBase64) {
    const r = await fetch('./arialBase64.txt');
    if (!r.ok) throw new Error('Arial font dosyası yüklenemedi.');
    cachedArialBase64 = (await r.text()).trim();
  }
  return cachedArialBase64;
};

const QUOTE_DRAFTS_STORAGE_KEY = 'osgb_quote_drafts_v1';

interface QuoteDraftValues {
  newBasePersonLimit: number;
  newBaseFee: number;
  newExtraPersonFee: number;
}

interface QuoteItem extends QuoteDraftValues {
  firmId: string;
  firmName: string;
  currentModel: PricingModel;
  currentBasePersonLimit: number;
  currentBaseFee: number;
  currentExtraPersonFee: number;
}

const readQuoteDrafts = (): Record<string, QuoteDraftValues> => {
  try {
    const raw = localStorage.getItem(QUOTE_DRAFTS_STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
};

const writeQuoteDrafts = (drafts: Record<string, QuoteDraftValues>) => {
  try {
    localStorage.setItem(QUOTE_DRAFTS_STORAGE_KEY, JSON.stringify(drafts));
  } catch {
    // localStorage doluysa sessizce geç
  }
};

const removeQuoteDraft = (firmId: string) => {
  const drafts = readQuoteDrafts();
  if (drafts[firmId]) {
    delete drafts[firmId];
    writeQuoteDrafts(drafts);
  }
};

// preferEmailFirst=true ise E-posta öncelikli; değilse Telefon (WhatsApp) öncelikli
const resolveFirmSendChannel = (firm: Firm, preferEmailFirst = false): 'whatsapp' | 'email' | null => {
  const phoneDigits = String(firm.phone || '').replace(/\D/g, '');
  const hasPhone = phoneDigits.length >= 10;
  const email = String(firm.email || '').trim();
  const hasEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  if (preferEmailFirst) {
    if (hasEmail) return 'email';
    if (hasPhone) return 'whatsapp';
    return null;
  }
  if (hasPhone) return 'whatsapp';
  if (hasEmail) return 'email';
  return null;
};

// Bağımlılıksız ZIP (STORE + CRC32 + UTF-8 dosya adı bayrağı) oluşturucu
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

const crc32 = (data: Uint8Array): number => {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < data.length; i++) {
    c = CRC32_TABLE[(c ^ data[i]) & 0xFF] ^ (c >>> 8);
  }
  return (c ^ 0xFFFFFFFF) >>> 0;
};

const createZipBlob = (files: { name: string; data: Uint8Array }[]): Blob => {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = encoder.encode(file.name);
    const data = file.data;
    const checksum = crc32(data);

    // Local file header (30 bytes + name)
    const lh = new Uint8Array(30 + nameBytes.length);
    const lhv = new DataView(lh.buffer);
    lhv.setUint32(0, 0x04034B50, true);
    lhv.setUint16(4, 20, true); // version needed
    lhv.setUint16(6, 0x0800, true); // UTF-8 filename
    lhv.setUint16(8, 0, true); // STORE (no compression)
    lhv.setUint16(10, 0, true); // mod time
    lhv.setUint16(12, 0x5421, true); // mod date
    lhv.setUint32(14, checksum, true);
    lhv.setUint32(18, data.length, true);
    lhv.setUint32(22, data.length, true);
    lhv.setUint16(26, nameBytes.length, true);
    lhv.setUint16(28, 0, true);
    lh.set(nameBytes, 30);

    localParts.push(lh, data);

    // Central directory header (46 bytes + name)
    const cd = new Uint8Array(46 + nameBytes.length);
    const cdv = new DataView(cd.buffer);
    cdv.setUint32(0, 0x02014B50, true);
    cdv.setUint16(4, 20, true);
    cdv.setUint16(6, 20, true);
    cdv.setUint16(8, 0x0800, true); // UTF-8 filename
    cdv.setUint16(10, 0, true); // STORE
    cdv.setUint16(12, 0, true);
    cdv.setUint16(14, 0x5421, true);
    cdv.setUint32(16, checksum, true);
    cdv.setUint32(20, data.length, true);
    cdv.setUint32(24, data.length, true);
    cdv.setUint16(28, nameBytes.length, true);
    cdv.setUint16(30, 0, true);
    cdv.setUint16(32, 0, true);
    cdv.setUint16(34, 0, true);
    cdv.setUint16(36, 0, true);
    cdv.setUint32(38, 0, true);
    cdv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);

    centralParts.push(cd);
    offset += lh.length + data.length;
  }

  const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const eocdv = new DataView(eocd.buffer);
  eocdv.setUint32(0, 0x06054B50, true);
  eocdv.setUint16(4, 0, true);
  eocdv.setUint16(6, 0, true);
  eocdv.setUint16(8, files.length, true);
  eocdv.setUint16(10, files.length, true);
  eocdv.setUint32(12, centralSize, true);
  eocdv.setUint32(16, offset, true);
  eocdv.setUint16(20, 0, true);

  return new Blob([...localParts, ...centralParts, eocd], { type: 'application/zip' });
};

const DEFAULT_INTRO = `<p><b>KONU:</b> {{YIL}} Yılı Fiyat Teklifi</p><br/><p>Sayın; <b>{{FIRMA_ADI}} Yetkilisi</b></p><p>{{ESKI_YIL}} yılı için ülke şartlarını da değerlendirerek her yıl olduğu gibi bu yıl da en uygun fiyatlandırmayı yapmaya çalıştık.</p><p>{{YIL}} yılı için belirlediğimiz fiyat aşağıdaki gibi olacaktır.</p><p>Sizlerle uzun yıllar çalışmak ümidiyle</p><p>Gereğini saygılarımızla bilginize sunarız.</p>`;
const DEFAULT_FOOTER = `<p><b>Soner KAYA</b></p><p>Cankaya OSGB Sorumlu Müdür</p><br/><p><span style="font-size: 12px;">*Fiyatlara K.D.V. Dahildir.</span></p><p><span style="font-size: 12px;">*Asgari ücrete yıl içinde zam yapılması durumunda fiyatlama değişecektir.</span></p><p><span style="font-size: 12px;">*Tehlike sınıfı değişirse fiyat değişecektir.</span></p><p><span style="font-size: 12px;">*Tetkikler fiyata dahil değil.</span></p>`;

const Quotes = () => {
  const [firms, setFirms] = useState<Firm[]>([]);
  const [quotes, setQuotes] = useState<Record<string, QuoteItem>>({});
  const quotesRef = useRef<Record<string, QuoteItem>>({});
  quotesRef.current = quotes;

  const [searchTerm, setSearchTerm] = useState('');
  const [quoteYear, setQuoteYear] = useState<number>(new Date().getFullYear() + 1);
  const [isGenerating, setIsGenerating] = useState<string | null>(null);
  const [isSendingRowId, setIsSendingRowId] = useState<string | null>(null);
  const [isApprovingId, setIsApprovingId] = useState<string | null>(null);
  const [isSavingAll, setIsSavingAll] = useState(false);

  // Seçim (Toplu ZIP / Toplu Gönder için opsiyonel seçim)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Toplu İşlem İlerleme Durumu
  const [bulkProgress, setBulkProgress] = useState<{
    mode: 'zip' | 'send' | 'save' | 'approve';
    current: number;
    total: number;
    label: string;
  } | null>(null);
  const bulkCancelRef = useRef(false);

  // Sunucu Arka Plan Toplu Gönderim Kuyruğu (Tarayıcı kapansa da devam eder)
  const [serverBulkJob, setServerBulkJob] = useState<any | null>(null);
  const [isControllingJob, setIsControllingJob] = useState(false);
  const prevJobStatusRef = useRef<string | null>(null);
  const [showAntiBanModal, setShowAntiBanModal] = useState(false);
  const [antiBanStatus, setAntiBanStatus] = useState<{ config: any; todayWaSentCount: number; remainingToday: number; withinWorkingHours: boolean } | null>(null);

  const loadAntiBanStatus = async () => {
    try {
      const res = await db.getWaAntiBanSettings();
      setAntiBanStatus(res);
    } catch (_) {}
  };

  const loadServerBulkJob = async () => {
    try {
      const res = await db.getLatestBulkJob('QUOTE');
      const job = res?.job || null;
      const prevStatus = prevJobStatusRef.current;
      prevJobStatusRef.current = job?.status || null;
      setServerBulkJob(job);
      if (prevStatus === 'RUNNING' && job && job.status !== 'RUNNING') {
        await db.initData();
        loadData();
      }
    } catch (_) {}
  };

  useEffect(() => {
    loadServerBulkJob();
    loadAntiBanStatus();
  }, []);

  useEffect(() => {
    if (!serverBulkJob || (serverBulkJob.status !== 'RUNNING' && serverBulkJob.status !== 'PREPARING')) return;
    const t = setInterval(() => {
      loadServerBulkJob();
    }, 3000);
    return () => clearInterval(t);
  }, [serverBulkJob?.id, serverBulkJob?.status]);

  const handlePauseServerBulkJob = async () => {
    if (!serverBulkJob?.id) return;
    setIsControllingJob(true);
    try {
      const res = await db.pauseBulkJob(serverBulkJob.id);
      setServerBulkJob(res.job || null);
      showToast('info', 'Toplu teklif gönderimi durduruldu. İstediğiniz zaman kaldığı yerden devam edebilirsiniz.');
    } catch (err: any) {
      showToast('error', err.message || 'Durdurulamadı.');
    } finally {
      setIsControllingJob(false);
    }
  };

  const handleResumeServerBulkJob = async () => {
    if (!serverBulkJob?.id) return;
    setIsControllingJob(true);
    try {
      const res = await db.resumeBulkJob(serverBulkJob.id, true);
      setServerBulkJob(res.job || null);
      prevJobStatusRef.current = res.job?.status || 'RUNNING';
      showToast('success', 'Toplu teklif gönderimi kaldığı yerden arka planda devam ediyor.');
    } catch (err: any) {
      showToast('error', err.message || 'Devam ettirilemedi.');
    } finally {
      setIsControllingJob(false);
    }
  };

  const handleClearServerBulkJob = async () => {
    if (!serverBulkJob?.id) return;
    setIsControllingJob(true);
    try {
      await db.clearBulkJob(serverBulkJob.id);
      setServerBulkJob(null);
      prevJobStatusRef.current = null;
    } catch (err: any) {
      showToast('error', err.message || 'Temizlenemedi.');
    } finally {
      setIsControllingJob(false);
    }
  };

  // Sayfa içi bildirim (toast)
  const [toast, setToast] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);
  const showToast = (type: 'success' | 'error' | 'info', text: string) => {
    setToast({ type, text });
    setTimeout(() => {
      setToast(prev => (prev?.text === text ? null : prev));
    }, 4500);
  };

  // Editor State
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [introText, setIntroText] = useState(DEFAULT_INTRO);
  const [footerText, setFooterText] = useState(DEFAULT_FOOTER);

  const [selectedGroup, setSelectedGroup] = useState<string>('ALL');
  const [groups, setGroups] = useState<string[]>([]);
  const [quotePage, setQuotePage] = useState<number>(1);
  const QUOTE_PAGE_SIZE = 50;

  // İletişim bilgisi eksikse açılan hızlı gönderim modalı
  const [sendModalFirm, setSendModalFirm] = useState<Firm | null>(null);
  const [sendChannel, setSendChannel] = useState<'whatsapp' | 'email' | 'both'>('whatsapp');
  const [sendPhone, setSendPhone] = useState('');
  const [sendEmail, setSendEmail] = useState('');
  const [sendSubject, setSendSubject] = useState('');
  const [sendMessage, setSendMessage] = useState('');
  const [saveContactToFirm, setSaveContactToFirm] = useState(true);
  const [isSendingQuote, setIsSendingQuote] = useState(false);
  const [sendFeedback, setSendFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    loadData();
  }, []);

  const loadData = () => {
    const loadedFirms = (db.getFirms() || []).filter(f => !f.isPassive);
    setFirms(loadedFirms);
    const loadedGroups = db.getFirmGroups ? db.getFirmGroups() : [];
    setGroups(loadedGroups);

    const settings = db.getGlobalSettings() || ({} as GlobalSettings);
    if (settings.quoteIntroTemplate) setIntroText(settings.quoteIntroTemplate);
    if (settings.quoteFooterTemplate) setFooterText(settings.quoteFooterTemplate);

    const savedDrafts = readQuoteDrafts();
    const initialQuotes: Record<string, QuoteItem> = {};
    loadedFirms.forEach(firm => {
      const draft = savedDrafts[firm.id];
      initialQuotes[firm.id] = {
        firmId: firm.id,
        firmName: firm.name,
        currentModel: firm.pricingModel,
        currentBasePersonLimit: firm.basePersonLimit || 0,
        currentBaseFee: firm.baseFee || 0,
        currentExtraPersonFee: firm.extraPersonFee || 0,
        newBasePersonLimit: draft ? draft.newBasePersonLimit : (firm.proposedBasePersonLimit ?? firm.basePersonLimit ?? 0),
        newBaseFee: draft ? draft.newBaseFee : (firm.proposedBaseFee ?? firm.baseFee ?? 0),
        newExtraPersonFee: draft ? draft.newExtraPersonFee : (firm.proposedExtraPersonFee ?? firm.extraPersonFee ?? 0),
      };
    });
    setQuotes(initialQuotes);
  };

  // Tek bir firmayı state içinde güncelle — diğer firmaların yazılmış taslaklarına ASLA dokunma!
  const patchSingleFirmInState = (savedFirm: Firm, syncCurrentPrices = false, clearDraft = true) => {
    setFirms(prev => prev.map(f => (f.id === savedFirm.id ? savedFirm : f)));
    setQuotes(prev => {
      const cur = prev[savedFirm.id];
      if (!cur) return prev;
      return {
        ...prev,
        [savedFirm.id]: {
          ...cur,
          firmName: savedFirm.name,
          currentModel: savedFirm.pricingModel,
          ...(syncCurrentPrices
            ? {
                currentBasePersonLimit: savedFirm.basePersonLimit || 0,
                currentBaseFee: savedFirm.baseFee || 0,
                currentExtraPersonFee: savedFirm.extraPersonFee || 0,
                newBasePersonLimit: savedFirm.basePersonLimit || 0,
                newBaseFee: savedFirm.baseFee || 0,
                newExtraPersonFee: savedFirm.extraPersonFee || 0,
              }
            : {}),
        },
      };
    });
    if (clearDraft) removeQuoteDraft(savedFirm.id);
  };

  // Birden fazla firmayı tek state ve tek localStorage yazımıyla güncelle
  const patchManyFirmsInState = (savedFirms: Firm[], syncCurrentPrices = false, clearDraft = true) => {
    if (!savedFirms || savedFirms.length === 0) return;
    const savedMap = new Map<string, Firm>();
    savedFirms.forEach(f => savedMap.set(f.id, f));

    setFirms(prev => prev.map(f => savedMap.get(f.id) || f));
    setQuotes(prev => {
      const next = { ...prev };
      savedFirms.forEach(savedFirm => {
        const cur = next[savedFirm.id];
        if (!cur) return;
        next[savedFirm.id] = {
          ...cur,
          firmName: savedFirm.name,
          currentModel: savedFirm.pricingModel,
          ...(syncCurrentPrices
            ? {
                currentBasePersonLimit: savedFirm.basePersonLimit || 0,
                currentBaseFee: savedFirm.baseFee || 0,
                currentExtraPersonFee: savedFirm.extraPersonFee || 0,
                newBasePersonLimit: savedFirm.basePersonLimit || 0,
                newBaseFee: savedFirm.baseFee || 0,
                newExtraPersonFee: savedFirm.extraPersonFee || 0,
              }
            : {}),
        };
      });
      return next;
    });

    if (clearDraft) {
      const drafts = readQuoteDrafts();
      let changed = false;
      savedFirms.forEach(f => {
        if (drafts[f.id]) {
          delete drafts[f.id];
          changed = true;
        }
      });
      if (changed) writeQuoteDrafts(drafts);
    }
  };

  const handleNewValueChange = (firmId: string, field: keyof QuoteDraftValues, value: string) => {
    const parsed = value === '' ? 0 : parseFloat(value);
    const numVal = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
    setQuotes(prev => {
      const existing = prev[firmId];
      if (!existing) return prev;
      const updatedItem: QuoteItem = { ...existing, [field]: numVal };
      const drafts = readQuoteDrafts();
      drafts[firmId] = {
        newBasePersonLimit: updatedItem.newBasePersonLimit,
        newBaseFee: updatedItem.newBaseFee,
        newExtraPersonFee: updatedItem.newExtraPersonFee,
      };
      writeQuoteDrafts(drafts);
      return { ...prev, [firmId]: updatedItem };
    });
  };

  const handleSaveTemplates = () => {
    const currentSettings = db.getGlobalSettings() || ({} as GlobalSettings);
    currentSettings.quoteIntroTemplate = introText;
    currentSettings.quoteFooterTemplate = footerText;
    db.saveGlobalSettings(currentSettings);
    setIsEditorOpen(false);
    showToast('success', 'Teklif şablonları başarıyla kaydedildi.');
  };

  const createHtmlToImage = async (html: string, widthPx: number = 800) => {
    const div = document.createElement('div');
    div.style.position = 'absolute';
    div.style.top = '0px';
    div.style.left = '0px';
    div.style.width = `${widthPx}px`;
    div.style.padding = '20px';
    div.style.margin = '0';
    div.style.backgroundColor = '#ffffff';
    div.style.fontFamily = 'Arial, sans-serif';
    div.style.fontSize = '16px';
    div.style.color = '#000000';
    div.style.lineHeight = '1.5';
    div.style.zIndex = '-1000';
    div.style.pointerEvents = 'none';

    const parsedDoc = new DOMParser().parseFromString(html, 'text/html');
    parsedDoc.querySelectorAll('script, iframe, object, embed, svg, style, link, meta').forEach(el => el.remove());
    parsedDoc.querySelectorAll('*').forEach(el => {
      Array.from(el.attributes).forEach(attr => {
        const attrName = attr.name.toLowerCase();
        const attrVal = String(attr.value || '').trim().toLowerCase();
        if (attrName.startsWith('on') || attrVal.startsWith('javascript:') || attrVal.startsWith('data:text/html')) {
          el.removeAttribute(attr.name);
        }
      });
    });
    div.innerHTML = parsedDoc.body.innerHTML;
    document.body.appendChild(div);

    await new Promise(r => setTimeout(r, 150));

    try {
      await toPng(div, { pixelRatio: 2, backgroundColor: '#ffffff' });
      const dataUrl = await toPng(div, { pixelRatio: 2, backgroundColor: '#ffffff' });
      document.body.removeChild(div);
      return dataUrl;
    } catch (e) {
      console.error('html-to-image hatası:', e);
      if (div.parentNode) document.body.removeChild(div);
      return null;
    }
  };

  const buildQuotePdf = async (firmId: string) => {
    const quote = quotesRef.current[firmId];
    if (!quote) throw new Error('Teklif verisi bulunamadı.');

    const { default: jsPDF } = await import('jspdf');
    await import('jspdf-autotable');

    const escapeHtml = (str: string) =>
      String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');

    const safeFirmName = escapeHtml(quote.firmName);
    const processedIntro = introText
      .replace(/{{FIRMA_ADI}}/g, safeFirmName)
      .replace(/{{YIL}}/g, quoteYear.toString())
      .replace(/{{ESKI_YIL}}/g, (quoteYear - 1).toString());

    const processedFooter = footerText
      .replace(/{{FIRMA_ADI}}/g, safeFirmName)
      .replace(/{{YIL}}/g, quoteYear.toString())
      .replace(/{{ESKI_YIL}}/g, (quoteYear - 1).toString());

    const introDataUrl = await createHtmlToImage(processedIntro, 800);
    const footerDataUrl = await createHtmlToImage(processedFooter, 800);

    const doc = new jsPDF();
    doc.setProperties({
      author: 'Mehmet Emin Sezgin',
      creator: 'OSGB ProFinans — © 2026 Mehmet Emin Sezgin (PolyForm Noncommercial 1.0.0)',
      subject: 'OSGB Finans ve Fatura Çıktısı',
    });

    const arialB64 = await loadArialBase64();
    doc.addFileToVFS('Arial.ttf', arialB64);
    doc.addFont('Arial.ttf', 'Arial', 'normal');
    doc.addFont('Arial.ttf', 'Arial', 'bold');

    let currentY = 15;

    if (COMPANY_LOGO_BASE64 && COMPANY_LOGO_BASE64.startsWith('data:image')) {
      try {
        const imgProps = doc.getImageProperties(COMPANY_LOGO_BASE64);
        const maxLogoWidth = 40;
        let finalW = maxLogoWidth;
        let finalH = (imgProps.height * maxLogoWidth) / imgProps.width;
        if (finalH > 25) {
          finalH = 25;
          finalW = (imgProps.width * finalH) / imgProps.height;
        }
        doc.addImage(COMPANY_LOGO_BASE64, 'PNG', 14, currentY, finalW, finalH);
        currentY += finalH + 15;
      } catch {
        doc.addImage(COMPANY_LOGO_BASE64, 'PNG', 14, currentY, 30, 30);
        currentY += 45;
      }
    } else {
      currentY += 10;
    }

    const rightX = 196;
    const today = new Date().toLocaleDateString('tr-TR');
    doc.setFont('Arial', 'normal');
    doc.setFontSize(12);
    doc.text(`Tarih: ${today}`, rightX, 25, { align: 'right' });

    if (introDataUrl) {
      const props = doc.getImageProperties(introDataUrl);
      const renderW = 180;
      const renderH = (props.height * renderW) / props.width;
      doc.addImage(introDataUrl, 'PNG', 14, currentY, renderW, renderH);
      currentY += renderH + 10;
    }

    (doc as any).autoTable({
      startY: currentY,
      head: [['Kalem', 'Eski Değer / Fiyat', 'Yeni Değer / Fiyat']],
      body: [
        [
          'Taban Kişi Limiti',
          `${quote.currentBasePersonLimit} Kişi`,
          `${quote.newBasePersonLimit || quote.currentBasePersonLimit} Kişi`,
        ],
        [
          'Taban Ücret (Aylık)',
          `${quote.currentBaseFee.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL`,
          `${quote.newBaseFee.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL`,
        ],
        [
          'Ekstra Kişi Başı Ücret',
          `${quote.currentExtraPersonFee.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL`,
          `${quote.newExtraPersonFee.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL`,
        ],
      ],
      styles: { font: 'Arial', fontStyle: 'normal', fontSize: 11, cellPadding: 5, textColor: [0, 0, 0], lineColor: [0, 0, 0], lineWidth: 0.1 },
      headStyles: { fillColor: [255, 255, 255], textColor: [0, 0, 0] },
      bodyStyles: { fillColor: [255, 255, 255] },
      theme: 'plain',
    });

    currentY = (doc as any).lastAutoTable.finalY + 15;

    if (footerDataUrl) {
      const props = doc.getImageProperties(footerDataUrl);
      const renderW = 180;
      const renderH = (props.height * renderW) / props.width;
      if (currentY + renderH > 280) {
        doc.addPage();
        currentY = 20;
      }
      doc.addImage(footerDataUrl, 'PNG', 14, currentY, renderW, renderH);
    }

    const safeName = quote.firmName.substring(0, 32).replace(/[^a-zA-Z0-9çğıöşüÇĞİÖŞÜ_-]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '') || 'Firma';
    const fileName = `${quoteYear}_Fiyat_Teklifi_${safeName}.pdf`;
    return { doc, fileName, quote };
  };

  const buildDefaultQuoteMessage = (firm: Firm, q: QuoteItem) =>
    `Sayın Yetkili (${firm.name}),\n\n` +
    `${quoteYear} yılı OSGB hizmet fiyat teklifimiz ekte PDF olarak sunulmuştur.\n` +
    `• Taban Kişi Limiti: ${q.newBasePersonLimit || q.currentBasePersonLimit} Kişi\n` +
    `• Aylık Taban Ücret: ${q.newBaseFee.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL\n` +
    `• Ekstra Kişi Başı Ücret: ${q.newExtraPersonFee.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL\n\n` +
    `Bilginize sunar, iyi çalışmalar dileriz.`;

  // Tekil PDF indir — diğer firmaların taslakları ASLA silinmez
  const handleDownloadSingleQuote = async (firmId: string) => {
    const firm = firms.find(f => f.id === firmId);
    const quote = quotesRef.current[firmId];
    if (!firm || !quote) return;
    setIsGenerating(firmId);

    try {
      const { doc, fileName } = await buildQuotePdf(firmId);
      doc.save(fileName);

      const updatedFirm: Firm = {
        ...firm,
        quoteStatus: firm.quoteStatus === 'ONAYLANDI' ? 'ONAYLANDI' : 'ONAYDA',
        proposedBasePersonLimit: quote.newBasePersonLimit,
        proposedBaseFee: quote.newBaseFee,
        proposedExtraPersonFee: quote.newExtraPersonFee,
      };
      const saved = await db.updateFirm(updatedFirm);
      patchSingleFirmInState(saved, false, true);
      showToast('success', `${firm.name} PDF indirildi ve teklif kaydedildi.`);
    } catch (err: any) {
      console.error(err);
      showToast('error', err?.message || 'PDF oluşturulurken veya kaydedilirken hata oluştu.');
    } finally {
      setIsGenerating(null);
    }
  };

  // Tek Tuş Gönderim (Öncelik: Telefon/WhatsApp -> E-posta; ikisi de yoksa modal açılır)
  const handleSmartSendQuote = async (firm: Firm) => {
    const q = quotesRef.current[firm.id];
    if (!q) return;

    const autoChannel = resolveFirmSendChannel(firm);
    if (!autoChannel) {
      setSendModalFirm(firm);
      setSendChannel('whatsapp');
      setSendPhone(firm.phone || '');
      setSendEmail(firm.email || '');
      setSendSubject(`${quoteYear} Yılı OSGB Fiyat Teklifi - ${firm.name}`);
      setSendMessage(buildDefaultQuoteMessage(firm, q));
      setSaveContactToFirm(true);
      setSendFeedback(null);
      return;
    }

    setIsSendingRowId(firm.id);
    try {
      const { doc, fileName, quote } = await buildQuotePdf(firm.id);
      const pdfBase64 = doc.output('datauristring');
      const subject = `${quoteYear} Yılı OSGB Fiyat Teklifi - ${firm.name}`;
      const message = buildDefaultQuoteMessage(firm, quote);

      await db.sendQuote({
        firmId: firm.id,
        firmName: firm.name,
        phone: autoChannel === 'whatsapp' ? String(firm.phone || '').trim() : undefined,
        email: autoChannel === 'email' ? String(firm.email || '').trim() : undefined,
        channel: autoChannel,
        subject,
        message,
        pdfBase64,
        fileName,
        saveContactToFirm: false,
      });

      const updatedFirm: Firm = {
        ...firm,
        quoteStatus: firm.quoteStatus === 'ONAYLANDI' ? 'ONAYLANDI' : 'ONAYDA',
        proposedBasePersonLimit: quote.newBasePersonLimit,
        proposedBaseFee: quote.newBaseFee,
        proposedExtraPersonFee: quote.newExtraPersonFee,
      };
      const saved = await db.updateFirm(updatedFirm);
      patchSingleFirmInState(saved, false, true);
      showToast(
        'success',
        `${firm.name} → ${autoChannel === 'whatsapp' ? 'WhatsApp' : 'E-posta'} ile gönderildi.`
      );
    } catch (err: any) {
      showToast('error', `${firm.name}: ${err?.message || 'Teklif gönderilemedi.'}`);
    } finally {
      setIsSendingRowId(null);
    }
  };

  const handleConfirmSendQuote = async () => {
    if (!sendModalFirm) return;

    const cleanPhoneDigits = sendPhone.replace(/\D/g, '');
    if ((sendChannel === 'whatsapp' || sendChannel === 'both') && cleanPhoneDigits.length < 10) {
      setSendFeedback({ type: 'error', text: 'Lütfen geçerli bir WhatsApp telefon numarası girin (en az 10 hane).' });
      return;
    }
    if ((sendChannel === 'email' || sendChannel === 'both') && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(sendEmail.trim())) {
      setSendFeedback({ type: 'error', text: 'Lütfen geçerli bir e-posta adresi girin.' });
      return;
    }

    setIsSendingQuote(true);
    setSendFeedback(null);
    try {
      const { doc, fileName, quote } = await buildQuotePdf(sendModalFirm.id);
      const pdfBase64 = doc.output('datauristring');

      const res = await db.sendQuote({
        firmId: sendModalFirm.id,
        firmName: sendModalFirm.name,
        phone: sendPhone.trim(),
        email: sendEmail.trim(),
        channel: sendChannel,
        subject: sendSubject.trim(),
        message: sendMessage.trim(),
        pdfBase64,
        fileName,
        saveContactToFirm,
      });

      const updatedFirm: Firm = {
        ...sendModalFirm,
        quoteStatus: sendModalFirm.quoteStatus === 'ONAYLANDI' ? 'ONAYLANDI' : 'ONAYDA',
        proposedBasePersonLimit: quote.newBasePersonLimit,
        proposedBaseFee: quote.newBaseFee,
        proposedExtraPersonFee: quote.newExtraPersonFee,
        ...(saveContactToFirm && sendPhone.trim() ? { phone: sendPhone.trim() } : {}),
        ...(saveContactToFirm && sendEmail.trim() ? { email: sendEmail.trim() } : {}),
      };
      const saved = await db.updateFirm(updatedFirm);
      patchSingleFirmInState(saved, false, true);

      setSendFeedback({ type: 'success', text: res.message || 'Fiyat teklifi başarıyla gönderildi.' });
      setTimeout(() => {
        setSendModalFirm(null);
        setSendFeedback(null);
      }, 1200);
    } catch (err: any) {
      setSendFeedback({ type: 'error', text: err.message || 'Teklif gönderilemedi.' });
    } finally {
      setIsSendingQuote(false);
    }
  };

  // Teklif Onayla → EN GÜNCEL yazılan değerleri doğrudan firma kartına kalıcı işle
  const handleApproveQuote = async (firmId: string) => {
    const firm = firms.find(f => f.id === firmId);
    const quote = quotesRef.current[firmId];
    if (!firm || !quote) return;

    const finalLimit = quote.newBasePersonLimit;
    const finalBase = quote.newBaseFee;
    const finalExtra = quote.newExtraPersonFee;

    const confirmed = window.confirm(
      `${firm.name} teklifini onaylamak istediğinize emin misiniz?\n\n` +
      `Firma kartına kalıcı işlenecek yeni değerler:\n` +
      `• Taban Kişi: ${finalLimit} Kişi\n` +
      `• Taban Ücret: ${finalBase.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL\n` +
      `• Ekstra Kişi: ${finalExtra.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL`
    );
    if (!confirmed) return;

    setIsApprovingId(firmId);
    try {
      const updatedFirm: Firm = {
        ...firm,
        quoteStatus: 'ONAYLANDI',
        basePersonLimit: finalLimit,
        baseFee: finalBase,
        extraPersonFee: finalExtra,
        proposedBasePersonLimit: finalLimit,
        proposedBaseFee: finalBase,
        proposedExtraPersonFee: finalExtra,
      };
      const saved = await db.updateFirm(updatedFirm);
      patchSingleFirmInState(saved, true, true);
      showToast('success', `${firm.name} onaylandı ve yeni fiyatlar firma kaydına kalıcı işlendi.`);
    } catch (err: any) {
      showToast('error', `Onay kaydedilemedi: ${err?.message || 'Sunucu hatası'}`);
    } finally {
      setIsApprovingId(null);
    }
  };

  const filteredFirms = firms.filter(f => {
    const matchesSearch = trIncludes(f.name, searchTerm);
    const matchesGroup =
      selectedGroup === 'ALL'
        ? true
        : selectedGroup === 'UNGROUPED'
          ? !f.group
          : f.group === selectedGroup;
    const matchesModel =
      f.pricingModel === PricingModel.STANDARD ||
      f.pricingModel === PricingModel.TOLERANCE ||
      f.pricingModel === PricingModel.PER_CAPITA;
    return matchesSearch && matchesGroup && matchesModel;
  });

  // Toplu işlemler için hedef liste: seçili firma varsa onlar, yoksa filtrelenen tüm firmalar
  const getTargetFirms = () => {
    if (selectedIds.size > 0) {
      return filteredFirms.filter(f => selectedIds.has(f.id));
    }
    return filteredFirms;
  };

  const toggleSelectFirm = (firmId: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(firmId)) next.delete(firmId);
      else next.add(firmId);
      return next;
    });
  };

  const totalQuotePages = Math.max(1, Math.ceil(filteredFirms.length / QUOTE_PAGE_SIZE));
  const safeQuotePage = Math.min(quotePage, totalQuotePages);
  const pageFirms = filteredFirms.slice((safeQuotePage - 1) * QUOTE_PAGE_SIZE, safeQuotePage * QUOTE_PAGE_SIZE);
  const allPageSelected = pageFirms.length > 0 && pageFirms.every(f => selectedIds.has(f.id));

  const toggleSelectCurrentPage = () => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (allPageSelected) {
        pageFirms.forEach(f => next.delete(f.id));
      } else {
        pageFirms.forEach(f => next.add(f.id));
      }
      return next;
    });
  };

  // Toplu PDF İndir (ZIP içinde her firmanın PDF'i ayrı)
  const handleBulkDownloadZip = async () => {
    const targets = getTargetFirms();
    if (targets.length === 0) {
      showToast('info', 'İndirilecek firma bulunamadı.');
      return;
    }

    bulkCancelRef.current = false;
    setBulkProgress({ mode: 'zip', current: 0, total: targets.length, label: 'Başlatılıyor...' });
    const files: { name: string; data: Uint8Array }[] = [];
    const savedPayloads: Array<{
      firmId: string;
      proposedBasePersonLimit: number;
      proposedBaseFee: number;
      proposedExtraPersonFee: number;
    }> = [];
    const usedNames = new Map<string, number>();
    let failedCount = 0;

    try {
      for (let i = 0; i < targets.length; i++) {
        if (bulkCancelRef.current) break;
        const firm = targets[i];
        setBulkProgress({ mode: 'zip', current: i + 1, total: targets.length, label: firm.name });

        try {
          const { doc, fileName, quote } = await buildQuotePdf(firm.id);
          const count = usedNames.get(fileName) || 0;
          usedNames.set(fileName, count + 1);
          const uniqueName = count === 0 ? fileName : fileName.replace(/\.pdf$/i, `_${count + 1}.pdf`);

          const buf = new Uint8Array(doc.output('arraybuffer'));
          files.push({ name: uniqueName, data: buf });

          savedPayloads.push({
            firmId: firm.id,
            proposedBasePersonLimit: quote.newBasePersonLimit,
            proposedBaseFee: quote.newBaseFee,
            proposedExtraPersonFee: quote.newExtraPersonFee,
          });
        } catch (err) {
          console.error(`ZIP oluşturma hatası (${firm.name}):`, err);
          failedCount++;
        }
      }

      if (files.length === 0) {
        showToast('error', 'Hiçbir PDF oluşturulamadı.');
        return;
      }

      let saveError: string | null = null;
      if (savedPayloads.length > 0) {
        try {
          setBulkProgress({ mode: 'zip', current: targets.length, total: targets.length, label: 'Teklifler sunucuya kaydediliyor...' });
          const res = await db.bulkUpdateFirmQuotes('save', savedPayloads);
          patchManyFirmsInState(res.firms, false, true);
        } catch (err: any) {
          saveError = err?.message || 'Sunucuya kaydedilemedi';
          console.error('Toplu ZIP teklif kayıt hatası:', err);
        }
      }

      const zipBlob = createZipBlob(files);
      const url = URL.createObjectURL(zipBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${quoteYear}_Fiyat_Teklifleri_Toplu.zip`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 5000);

      showToast(
        saveError ? 'info' : 'success',
        `${files.length} firmanın PDF'i tek ZIP olarak indirildi${failedCount ? ` (${failedCount} PDF hatası)` : ''}${saveError ? ` — kayıt uyarısı: ${saveError}` : ''}${bulkCancelRef.current ? ' (iptal edildi)' : ''}.`
      );
    } finally {
      setBulkProgress(null);
    }
  };

  // Toplu Gönderim — Sunucu Arka Plan Kuyruğu (Tarayıcı kapansa / oturum kapansa da devam eder)
  const handleBulkSendQuotes = async () => {
    const rawTargets = getTargetFirms();
    if (rawTargets.length === 0) {
      showToast('info', 'Gönderilecek firma bulunamadı.');
      return;
    }

    // Elle seçim yapılmadıysa daha önce gönderilmiş (ONAYDA) veya onaylanmış (ONAYLANDI) firmalara tekrar gönderme
    const isManualPick = selectedIds.size > 0;
    const alreadySentCount = isManualPick
      ? 0
      : rawTargets.filter(f => f.quoteStatus === 'ONAYDA' || f.quoteStatus === 'ONAYLANDI').length;
    const targets = isManualPick
      ? rawTargets
      : rawTargets.filter(f => f.quoteStatus !== 'ONAYDA' && f.quoteStatus !== 'ONAYLANDI');

    if (targets.length === 0) {
      showToast('info', 'Gönderilecek yeni firma kalmadı; seçili listedeki tüm firmalara daha önce teklif gönderilmiş.');
      return;
    }

    const preferEmailFirst = Boolean(antiBanStatus?.config?.enabled && antiBanStatus?.config?.preferEmailFirst);
    let wpCount = 0;
    let mailCount = 0;
    let skipCount = 0;
    targets.forEach(f => {
      const ch = resolveFirmSendChannel(f, preferEmailFirst);
      if (ch === 'whatsapp') wpCount++;
      else if (ch === 'email') mailCount++;
      else skipCount++;
    });

    const totalEligible = wpCount + mailCount;
    if (totalEligible === 0) {
      showToast('error', 'Hedef firmaların hiçbirinde geçerli telefon veya e-posta kaydı yok.');
      return;
    }

    const ok = window.confirm(
      `Arka Plan Toplu Fiyat Teklifi Gönderimi (${targets.length} yeni firma):\n\n` +
      `• WhatsApp (öncelikli): ${wpCount} firma\n` +
      `• E-posta: ${mailCount} firma\n` +
      (alreadySentCount > 0 ? `• Daha önce gönderilmiş / onayda / onaylı (atlanacak): ${alreadySentCount} firma\n` : '') +
      `• İletişim bilgisi yok (atlanacak): ${skipCount} firma\n\n` +
      `PDFler hazırlanıp sunucuya aktarılacak; sonrasında tarayıcıyı veya oturumu kapatsanız bile gönderim arka planda devam edecektir.\n\nBaşlatılsın mı?`
    );
    if (!ok) return;

    bulkCancelRef.current = false;
    setBulkProgress({ mode: 'send', current: 0, total: totalEligible, label: 'Sunucu kuyruğuna aktarılıyor...' });

    try {
      const items: Array<{
        firmId: string;
        firmName: string;
        phone: string;
        email: string;
        channel: 'whatsapp' | 'email';
        subject: string;
        message: string;
        fileName: string;
        quote: {
          currentBasePersonLimit: number;
          newBasePersonLimit: number;
          currentBaseFee: number;
          newBaseFee: number;
          currentExtraPersonFee: number;
          newExtraPersonFee: number;
        };
      }> = [];

      for (const firm of targets) {
        const ch = resolveFirmSendChannel(firm, preferEmailFirst);
        if (!ch) continue;
        const q = quotesRef.current[firm.id] || {
          currentBasePersonLimit: firm.basePersonLimit || 0,
          newBasePersonLimit: firm.proposedBasePersonLimit ?? firm.basePersonLimit ?? 0,
          currentBaseFee: firm.baseFee || 0,
          newBaseFee: firm.proposedBaseFee ?? firm.baseFee ?? 0,
          currentExtraPersonFee: firm.extraPersonFee || 0,
          newExtraPersonFee: firm.proposedExtraPersonFee ?? firm.extraPersonFee ?? 0,
        };
        const safeName = firm.name.replace(/[^\w\s-çğıöşüÇĞİÖŞÜ]/g, '').trim().replace(/\s+/g, '_');
        items.push({
          firmId: firm.id,
          firmName: firm.name,
          phone: ch === 'whatsapp' ? String(firm.phone || '').trim() : '',
          email: ch === 'email' ? String(firm.email || '').trim() : '',
          channel: ch,
          subject: `${quoteYear} Yılı OSGB Fiyat Teklifi - ${firm.name}`,
          message: buildDefaultQuoteMessage(firm, q as any),
          fileName: `Teklif_${quoteYear}_${safeName || 'Firma'}.pdf`,
          quote: {
            currentBasePersonLimit: Number(q.currentBasePersonLimit) || 0,
            newBasePersonLimit: Number(q.newBasePersonLimit) || Number(q.currentBasePersonLimit) || 0,
            currentBaseFee: Number(q.currentBaseFee) || 0,
            newBaseFee: Number(q.newBaseFee) || 0,
            currentExtraPersonFee: Number(q.currentExtraPersonFee) || 0,
            newExtraPersonFee: Number(q.newExtraPersonFee) || 0,
          },
        });
      }

      if (items.length === 0) {
        showToast('error', 'Gönderilecek uygun firma bulunamadı.');
        return;
      }

      // Kullanıcı "Tümünü Kaydet"e basmadan doğrudan "Toplu Gönder"e bassa bile yeni fiyatlar kaybolmasın
      const savePayload = items.map(it => ({
        firmId: it.firmId,
        proposedBasePersonLimit: it.quote.newBasePersonLimit,
        proposedBaseFee: it.quote.newBaseFee,
        proposedExtraPersonFee: it.quote.newExtraPersonFee,
      }));
      const savedQuotesRes = await db.bulkUpdateFirmQuotes('save', savePayload);
      patchManyFirmsInState(savedQuotesRes.firms, false, true);

      const startRes = await db.startDirectQuoteBulkQueue({
        title: `${quoteYear} Yılı Toplu Fiyat Teklifi (${items.length} firma)`,
        quoteYear,
        introText,
        footerText,
        items,
      });
      setServerBulkJob(startRes.job || null);
      prevJobStatusRef.current = startRes.job?.status || 'RUNNING';
      showToast(
        'success',
        `${items.length} teklif anında sunucu kuyruğuna alındı! PDFler sunucuda üretilip gönderiliyor — tarayıcıyı kapatsanız bile devam eder.`
      );
    } catch (err: any) {
      showToast('error', err.message || 'Toplu gönderim kuyruğu başlatılamadı.');
    } finally {
      setBulkProgress(null);
      bulkCancelRef.current = false;
    }
  };

  // Tüm Teklifleri Taslak Olarak Kalıcı Kaydet (Tek Atomik Transaction)
  const handleSaveAllQuotes = async () => {
    const targets = getTargetFirms();
    if (targets.length === 0) return;

    const payload = targets
      .map(firm => {
        const q = quotesRef.current[firm.id];
        if (!q) return null;
        return {
          firmId: firm.id,
          proposedBasePersonLimit: q.newBasePersonLimit,
          proposedBaseFee: q.newBaseFee,
          proposedExtraPersonFee: q.newExtraPersonFee,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    if (payload.length === 0) {
      showToast('info', 'Kaydedilecek teklif verisi bulunamadı.');
      return;
    }

    setIsSavingAll(true);
    bulkCancelRef.current = false;
    setBulkProgress({ mode: 'save', current: payload.length, total: payload.length, label: `${payload.length} firma tek seferde kaydediliyor...` });

    try {
      const res = await db.bulkUpdateFirmQuotes('save', payload);
      patchManyFirmsInState(res.firms, false, true);
      showToast(
        res.skippedCount > 0 ? 'info' : 'success',
        `${res.updatedCount} firmanın teklif taslağı tek seferde kalıcı kaydedildi${res.skippedCount ? ` (${res.skippedCount} firma atlandı)` : ''}.`
      );
    } catch (err: any) {
      showToast('error', `Teklifler kaydedilemedi: ${err?.message || 'Sunucu hatası'}`);
    } finally {
      setIsSavingAll(false);
      setBulkProgress(null);
    }
  };

  // Tüm Teklifleri Onayla ve Ana Sözleşme Fiyatına İşle (Tek Atomik Transaction)
  const handleApproveAllQuotes = async () => {
    const targets = getTargetFirms().filter(f => {
      const q = quotesRef.current[f.id];
      return q && q.newBaseFee > 0;
    });

    if (targets.length === 0) {
      showToast('info', 'Onaylanacak geçerli fiyat teklifi bulunamadı.');
      return;
    }

    if (
      !window.confirm(
        `DİKKAT: ${targets.length} firmanın yeni teklif fiyatları kalıcı olarak firma kartındaki ana sözleşme fiyatı yapılacaktır. Onaylıyor musunuz?`
      )
    ) {
      return;
    }

    const payload = targets
      .map(firm => {
        const q = quotesRef.current[firm.id];
        if (!q) return null;
        return {
          firmId: firm.id,
          proposedBasePersonLimit: q.newBasePersonLimit,
          proposedBaseFee: q.newBaseFee,
          proposedExtraPersonFee: q.newExtraPersonFee,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    bulkCancelRef.current = false;
    setBulkProgress({ mode: 'approve', current: payload.length, total: payload.length, label: `${payload.length} firma tek seferde onaylanıyor...` });

    try {
      const res = await db.bulkUpdateFirmQuotes('approve', payload);
      patchManyFirmsInState(res.firms, true, true);
      showToast(
        res.skippedCount > 0 ? 'info' : 'success',
        `${res.updatedCount} firmanın sözleşme fiyatları tek seferde kalıcı güncellendi${res.skippedCount ? ` (${res.skippedCount} firma atlandı)` : ''}.`
      );
    } catch (err: any) {
      showToast('error', `Toplu onay kaydedilemedi: ${err?.message || 'Sunucu hatası'}`);
    } finally {
      setBulkProgress(null);
    }
  };

  const modules = {
    toolbar: [
      [{ header: [1, 2, 3, false] }],
      ['bold', 'italic', 'underline', 'strike'],
      [{ color: [] }, { background: [] }],
      [{ list: 'ordered' }, { list: 'bullet' }],
      ['clean'],
    ],
  };

  const activeTargetCount = getTargetFirms().length;

  return (
    <div className="space-y-4 max-w-7xl mx-auto pb-8">
      {/* HEADER */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-100 flex items-center gap-3">
            <FileSignature className="w-7 h-7 text-blue-500" />
            Fiyat Teklifi Hazırlama
          </h1>
          <p className="text-xs sm:text-sm text-slate-400 mt-0.5">
            Yazılan teklif tutarları otomatik taslak olarak korunur; sayfa değiştirince veya PDF indirince silinmez.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 bg-slate-800 rounded-lg px-3 py-2 border border-slate-700">
            <span className="text-xs sm:text-sm text-slate-300">Teklif Yılı:</span>
            <input
              type="number"
              value={quoteYear}
              onChange={e => setQuoteYear(Number(e.target.value))}
              className="bg-slate-900 border border-slate-600 rounded px-2 py-1 text-white text-sm w-20 outline-none focus:border-blue-500"
            />
          </div>
          <button
            onClick={() => setIsEditorOpen(true)}
            className="bg-purple-600 hover:bg-purple-500 text-white px-4 py-2 rounded-lg text-xs sm:text-sm font-medium transition-colors flex items-center gap-2 shadow-lg shadow-purple-900/20"
          >
            <Settings size={16} /> Şablonu Düzenle
          </button>
        </div>
      </div>

      {/* TOAST BİLDİRİM */}
      {toast && (
        <div
          className={`p-3 rounded-xl text-xs font-semibold border flex items-center justify-between gap-2 ${
            toast.type === 'success'
              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
              : toast.type === 'error'
                ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                : 'bg-blue-500/15 border-blue-500/40 text-blue-300'
          }`}
        >
          <div className="flex items-center gap-2">
            {toast.type === 'error' ? <AlertCircle size={15} /> : <CheckCircle size={15} />}
            <span>{toast.text}</span>
          </div>
          <button onClick={() => setToast(null)} className="opacity-70 hover:opacity-100"><X size={14} /></button>
        </div>
      )}

      {/* TOPLU İŞLEM İLERLEME ÇUBUĞU */}
      {bulkProgress && (
        <div className="bg-slate-800 border border-blue-500/50 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-lg">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <Loader2 className="w-5 h-5 text-blue-400 animate-spin shrink-0" />
            <div className="min-w-0 flex-1">
              <div className="text-xs font-bold text-white truncate">
                {bulkProgress.mode === 'zip' && 'ZIP hazırlanıyor'}
                {bulkProgress.mode === 'send' && 'Teklifler gönderiliyor'}
                {bulkProgress.mode === 'save' && 'Taslaklar kaydediliyor'}
                {bulkProgress.mode === 'approve' && 'Teklifler onaylanıyor'}
                : {bulkProgress.current} / {bulkProgress.total} — {bulkProgress.label}
              </div>
              <div className="w-full h-1.5 bg-slate-900 rounded-full overflow-hidden mt-1.5">
                <div
                  className="h-full bg-blue-500 transition-all duration-200"
                  style={{ width: `${bulkProgress.total > 0 ? Math.round((bulkProgress.current / bulkProgress.total) * 100) : 0}%` }}
                />
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => { bulkCancelRef.current = true; }}
            className="px-3 py-1.5 rounded-lg bg-rose-600/20 hover:bg-rose-600 text-rose-300 hover:text-white border border-rose-500/30 text-xs font-bold shrink-0 transition-colors"
          >
            Durdur
          </button>
        </div>
      )}

      {/* TOPLU İŞLEM ARAÇ ÇUBUĞU (Yüzde zam otomasyonu kaldırıldı) */}
      <div className="bg-slate-800/90 border border-slate-700 p-3.5 rounded-xl shadow-lg flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={Boolean(bulkProgress) || activeTargetCount === 0}
            onClick={handleBulkDownloadZip}
            className="bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white font-bold text-xs px-3.5 py-2 rounded-lg flex items-center gap-1.5 shadow-md transition-all active:scale-95"
            title="Her firmanın PDF teklifini tek bir ZIP dosyası içinde ayrı ayrı indirir"
          >
            <FolderArchive className="w-4 h-4" />
            <span>Toplu PDF İndir (ZIP) ({activeTargetCount})</span>
          </button>

          <button
            type="button"
            disabled={Boolean(bulkProgress) || activeTargetCount === 0}
            onClick={handleBulkSendQuotes}
            className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-bold text-xs px-3.5 py-2 rounded-lg flex items-center gap-1.5 shadow-md transition-all active:scale-95"
            title="Öncelik WhatsApp (veya E-Posta Öncelikli Mod açıksa E-Posta) ile PDF teklif gönderir"
          >
            <Send className="w-4 h-4" />
            <span>Toplu Gönder (WP / Mail) ({activeTargetCount})</span>
          </button>

          <button
            type="button"
            onClick={() => setShowAntiBanModal(true)}
            className={`font-bold text-xs px-3 py-2 rounded-lg flex items-center gap-1.5 border transition-colors ${
              antiBanStatus?.config?.enabled === false
                ? 'bg-slate-700/60 hover:bg-slate-700 text-slate-300 border-slate-600'
                : 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border-amber-500/40'
            }`}
            title="WhatsApp hız limiti, parti molası, günlük kota ve E-posta öncelikli mod ayarları"
          >
            <ShieldAlert className="w-4 h-4" />
            <span>
              WP Anti-Ban
              {antiBanStatus ? ` (${antiBanStatus.todayWaSentCount}/${antiBanStatus.config.dailyLimit})` : ''}
            </span>
          </button>

          {selectedIds.size > 0 && (
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="text-xs text-slate-300 hover:text-white bg-slate-700/70 hover:bg-slate-700 px-2.5 py-2 rounded-lg border border-slate-600"
            >
              Seçimi Temizle ({selectedIds.size})
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={Boolean(bulkProgress) || isSavingAll || activeTargetCount === 0}
            onClick={handleSaveAllQuotes}
            className="bg-slate-700 hover:bg-slate-600 disabled:opacity-40 text-slate-200 hover:text-white font-semibold text-xs px-3.5 py-2 rounded-lg flex items-center gap-1.5 border border-slate-600 transition-colors"
            title="Yapılan tüm teklif fiyatlarını taslak olarak sunucuya kaydeder"
          >
            <Save className="w-4 h-4 text-purple-400" />
            <span>Teklifleri Kaydet</span>
          </button>

          <button
            type="button"
            disabled={Boolean(bulkProgress) || activeTargetCount === 0}
            onClick={handleApproveAllQuotes}
            className="bg-green-600 hover:bg-green-500 disabled:opacity-40 text-white font-bold text-xs px-3.5 py-2 rounded-lg flex items-center gap-1.5 shadow-md transition-all active:scale-95"
            title="Tüm teklif fiyatlarını onaylar ve firmaların ana sözleşme fiyatı yapar"
          >
            <CheckCircle className="w-4 h-4" />
            <span>Tümünü Onayla ve Fiyatları Güncelle</span>
          </button>
        </div>
      </div>

      {/* SUNUCU ARKA PLAN TOPLU GÖNDERİM KARTI */}
      {serverBulkJob && (() => {
        const total = Number(serverBulkJob.total_count) || 0;
        const sent = Number(serverBulkJob.sent_count) || 0;
        const failed = Number(serverBulkJob.failed_count) || 0;
        const pending = Number(serverBulkJob.pending_count) || 0;
        const pct = total > 0 ? Math.min(100, Math.round(((sent + failed) / total) * 100)) : 0;
        const isRunning = serverBulkJob.status === 'RUNNING' || serverBulkJob.status === 'PREPARING';
        const isPaused = serverBulkJob.status === 'PAUSED';
        const canResume = !isRunning && (isPaused || pending > 0 || failed > 0);
        return (
          <div className={`rounded-xl border px-4 py-3 shadow-lg flex flex-col gap-2.5 ${
            isRunning
              ? 'bg-emerald-950/40 border-emerald-500/40'
              : isPaused
                ? 'bg-amber-950/35 border-amber-500/40'
                : failed > 0
                  ? 'bg-rose-950/30 border-rose-500/40'
                  : 'bg-slate-800/80 border-slate-700'
          }`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                {isRunning ? (
                  <Loader2 className="w-4 h-4 animate-spin text-emerald-400 shrink-0" />
                ) : isPaused ? (
                  <Clock className="w-4 h-4 text-amber-400 shrink-0" />
                ) : failed > 0 ? (
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                ) : (
                  <CheckCircle className="w-4 h-4 text-emerald-400 shrink-0" />
                )}
                <div className="min-w-0">
                  <div className="text-xs font-bold text-white flex items-center gap-2 flex-wrap">
                    <span>{serverBulkJob.title || 'Arka Plan Toplu Teklif Gönderimi'}</span>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${
                      isRunning ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' :
                      isPaused ? 'bg-amber-500/20 text-amber-300 border-amber-500/40' :
                      failed > 0 ? 'bg-rose-500/20 text-rose-300 border-rose-500/40' :
                      'bg-blue-500/20 text-blue-300 border-blue-500/40'
                    }`}>
                      {isRunning ? 'ARKA PLANDA GÖNDERİLİYOR' : isPaused ? 'DURDURULDU' : 'TAMAMLANDI'}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-300 mt-0.5">
                    <strong>{sent}</strong>/{total} gönderildi
                    {failed > 0 && <span className="text-rose-300"> • <strong>{failed}</strong> hata</span>}
                    {pending > 0 && <span className="text-amber-300"> • <strong>{pending}</strong> bekliyor</span>}
                    {serverBulkJob.current_label && <span className="text-slate-400"> • {serverBulkJob.current_label}</span>}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                {isRunning && (
                  <button
                    type="button"
                    disabled={isControllingJob}
                    onClick={handlePauseServerBulkJob}
                    className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold disabled:opacity-50"
                  >
                    Durdur
                  </button>
                )}
                {canResume && (
                  <button
                    type="button"
                    disabled={isControllingJob}
                    onClick={handleResumeServerBulkJob}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1 disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Kaldığı Yerden Devam Et</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={isControllingJob}
                  onClick={handleClearServerBulkJob}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold border border-slate-700 disabled:opacity-50"
                  title="Kuyruk kartını kapat ve temizle"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="w-full h-1.5 bg-slate-900 rounded-full overflow-hidden">
              <div className="h-full bg-emerald-500 transition-all duration-300" style={{ width: `${pct}%` }} />
            </div>

            <div className="text-[10.5px] text-slate-400">
              Sunucu arka planda gönderiyor — tarayıcıyı kapatsanız veya oturumdan çıksanız da devam eder.
              {serverBulkJob.last_error && <span className="text-rose-300 ml-2">Son hata: {serverBulkJob.last_error}</span>}
            </div>
          </div>
        );
      })()}

      {/* ARAMA + FİLTRE + TABLO */}
      <div className="bg-slate-800/50 rounded-xl border border-slate-700/50 shadow-xl overflow-hidden backdrop-blur-sm">
        <div className="p-3.5 border-b border-slate-700/50 flex flex-col sm:flex-row justify-between items-stretch sm:items-center gap-3 bg-slate-800/80">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative w-64">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
              <input
                type="text"
                placeholder="Firma Ara..."
                value={searchTerm}
                onChange={e => { setSearchTerm(e.target.value); setQuotePage(1); }}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg pl-9 pr-4 py-1.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-500 transition-all"
              />
            </div>

            {groups.length > 0 && (
              <div className="flex items-center gap-1.5 bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5">
                <Filter className="w-4 h-4 text-slate-400" />
                <select
                  value={selectedGroup}
                  onChange={e => { setSelectedGroup(e.target.value); setQuotePage(1); }}
                  className="bg-transparent text-xs text-white outline-none cursor-pointer"
                >
                  <option value="ALL" className="bg-slate-900">Tüm Gruplar ({firms.length})</option>
                  {groups.map(grp => (
                    <option key={grp} value={grp} className="bg-slate-900">
                      {grp} ({firms.filter(f => f.group === grp).length})
                    </option>
                  ))}
                  <option value="UNGROUPED" className="bg-slate-900">Grupsuz Firmalar</option>
                </select>
              </div>
            )}
          </div>

          <div className="text-xs text-slate-400">
            Listelenen: <b className="text-white font-mono">{filteredFirms.length}</b> firma
            {selectedIds.size > 0 && <span className="ml-2 text-blue-400">• Seçili: <b className="font-mono">{selectedIds.size}</b></span>}
          </div>
        </div>

        <div className="w-full">
          <table className="w-full text-left border-collapse table-fixed">
            <thead>
              <tr className="bg-slate-900/50 text-slate-400 text-[10px] sm:text-[11px] uppercase tracking-wider border-b border-slate-700">
                <th className="px-2 py-3 w-9 text-center">
                  <input
                    type="checkbox"
                    checked={allPageSelected}
                    onChange={toggleSelectCurrentPage}
                    title="Bu sayfadaki tüm firmaları seç / kaldır"
                    className="rounded border-slate-600 bg-slate-900 accent-blue-500 cursor-pointer"
                  />
                </th>
                <th className="px-2 py-3 font-medium">Firma Adı &amp; İletişim</th>
                <th className="px-2 py-3 font-medium text-center w-20 sm:w-24">Taban Kişi</th>
                <th className="px-2 py-3 font-medium text-center w-24 sm:w-28">Taban Ücret (TL)</th>
                <th className="px-2 py-3 font-medium text-center w-24 sm:w-28">Ekstra Kişi (TL)</th>
                <th className="px-2 py-3 font-medium text-center w-28 sm:w-36">İşlemler</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-700/50">
              {filteredFirms.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-6 py-8 text-center text-slate-400">
                    Kayıtlı veya aranan kriterde uygun firma bulunamadı.
                  </td>
                </tr>
              ) : (
                pageFirms.map(firm => {
                  const q = quotes[firm.id];
                  if (!q) return null;
                  const autoChannel = resolveFirmSendChannel(firm);
                  const isBusyRow = isGenerating === firm.id || isSendingRowId === firm.id || isApprovingId === firm.id;

                  return (
                    <tr key={firm.id} className={`hover:bg-slate-700/30 transition-colors ${selectedIds.has(firm.id) ? 'bg-blue-950/25' : ''}`}>
                      <td className="px-2 py-2.5 text-center align-middle">
                        <input
                          type="checkbox"
                          checked={selectedIds.has(firm.id)}
                          onChange={() => toggleSelectFirm(firm.id)}
                          className="rounded border-slate-600 bg-slate-900 accent-blue-500 cursor-pointer"
                        />
                      </td>
                      <td className="px-2 py-2.5 align-middle overflow-hidden">
                        <div className="text-xs sm:text-sm font-medium text-slate-200 truncate" title={firm.name}>{firm.name}</div>
                        <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                          <span className="text-[9px] sm:text-[10px] text-slate-500 truncate">{q.currentModel}</span>
                          {autoChannel === 'whatsapp' && (
                            <span className="text-[9px] bg-emerald-500/15 text-emerald-300 px-1.5 py-0.5 rounded font-mono truncate max-w-[130px]" title={firm.phone}>
                              WP
                            </span>
                          )}
                          {autoChannel === 'email' && (
                            <span className="text-[9px] bg-sky-500/15 text-sky-300 px-1.5 py-0.5 rounded truncate max-w-[150px]" title={firm.email}>
                              Mail
                            </span>
                          )}
                          {!autoChannel && (
                            <span className="text-[9px] bg-rose-500/15 text-rose-300 px-1.5 py-0.5 rounded">
                              İletişim Yok
                            </span>
                          )}
                          {firm.quoteStatus === 'ONAYDA' && (
                            <span className="text-[9px] bg-yellow-500/20 text-yellow-300 px-1.5 py-0.5 rounded flex items-center gap-1">
                              <Clock size={9} /> Onay Bekliyor
                            </span>
                          )}
                          {firm.quoteStatus === 'ONAYLANDI' && (
                            <span className="text-[9px] bg-green-500/20 text-green-400 px-1.5 py-0.5 rounded flex items-center gap-1">
                              <CheckCircle size={9} /> Onaylandı
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-2 py-2.5 align-middle">
                        <div className="flex flex-col gap-1 items-center">
                          <div className="text-[9px] sm:text-[11px] text-slate-400 line-through">{q.currentBasePersonLimit} Kişi</div>
                          <input
                            type="number"
                            min="0"
                            value={q.newBasePersonLimit === 0 ? '' : q.newBasePersonLimit}
                            onChange={e => handleNewValueChange(firm.id, 'newBasePersonLimit', e.target.value)}
                            placeholder="0"
                            className="w-full max-w-[4rem] sm:max-w-[5rem] bg-slate-900 border border-slate-600 text-white rounded px-1 py-1 text-[10px] sm:text-xs text-center focus:border-blue-500 outline-none"
                          />
                        </div>
                      </td>
                      <td className="px-2 py-2.5 align-middle">
                        <div className="flex flex-col gap-1 items-center">
                          <div className="text-[9px] sm:text-[11px] text-slate-400 line-through truncate w-full text-center" title={`${q.currentBaseFee.toLocaleString('tr-TR')} TL`}>
                            {q.currentBaseFee.toLocaleString('tr-TR')} TL
                          </div>
                          <input
                            type="number"
                            min="0"
                            value={q.newBaseFee === 0 ? '' : q.newBaseFee}
                            onChange={e => handleNewValueChange(firm.id, 'newBaseFee', e.target.value)}
                            placeholder="0"
                            className="w-full max-w-[5rem] sm:max-w-[6rem] bg-slate-900 border border-slate-600 text-white rounded px-1 py-1 text-[10px] sm:text-xs text-center focus:border-blue-500 outline-none"
                          />
                        </div>
                      </td>
                      <td className="px-2 py-2.5 align-middle">
                        <div className="flex flex-col gap-1 items-center">
                          <div className="text-[9px] sm:text-[11px] text-slate-400 line-through truncate w-full text-center" title={`${q.currentExtraPersonFee.toLocaleString('tr-TR')} TL`}>
                            {q.currentExtraPersonFee.toLocaleString('tr-TR')} TL
                          </div>
                          <input
                            type="number"
                            min="0"
                            value={q.newExtraPersonFee === 0 ? '' : q.newExtraPersonFee}
                            onChange={e => handleNewValueChange(firm.id, 'newExtraPersonFee', e.target.value)}
                            placeholder="0"
                            className="w-full max-w-[5rem] sm:max-w-[6rem] bg-slate-900 border border-slate-600 text-white rounded px-1 py-1 text-[10px] sm:text-xs text-center focus:border-blue-500 outline-none"
                          />
                        </div>
                      </td>
                      <td className="px-2 py-2.5 align-middle text-center">
                        <div className="flex gap-1 justify-center items-center flex-wrap">
                          <button
                            onClick={() => handleDownloadSingleQuote(firm.id)}
                            disabled={isBusyRow || Boolean(bulkProgress)}
                            className="bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white p-1.5 rounded-lg transition-colors inline-flex justify-center items-center"
                            title="PDF İndir (Teklif taslak kaydedilir, diğer satırlar silinmez)"
                          >
                            {isGenerating === firm.id ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
                          </button>

                          {/* Tek Tuş Akıllı Gönderim: Öncelik Telefon (WP) -> E-posta -> Modal */}
                          <button
                            onClick={() => handleSmartSendQuote(firm)}
                            disabled={isBusyRow || Boolean(bulkProgress)}
                            className={`${
                              autoChannel === 'whatsapp'
                                ? 'bg-emerald-600 hover:bg-emerald-500'
                                : autoChannel === 'email'
                                  ? 'bg-sky-600 hover:bg-sky-500'
                                  : 'bg-slate-600 hover:bg-slate-500'
                            } disabled:opacity-40 text-white px-2 py-1.5 rounded-lg transition-colors inline-flex justify-center items-center gap-1 text-[10px] font-bold`}
                            title={
                              autoChannel === 'whatsapp'
                                ? `Tek tık WhatsApp ile gönder (${firm.phone})`
                                : autoChannel === 'email'
                                  ? `Tek tık E-posta ile gönder (${firm.email})`
                                  : 'İletişim bilgisi yok — bilgi girip göndermek için tıklayın'
                            }
                          >
                            {isSendingRowId === firm.id ? (
                              <Loader2 size={13} className="animate-spin" />
                            ) : autoChannel === 'whatsapp' ? (
                              <MessageSquare size={13} />
                            ) : autoChannel === 'email' ? (
                              <Mail size={13} />
                            ) : (
                              <Send size={13} />
                            )}
                            <span className="hidden sm:inline">
                              {autoChannel === 'whatsapp' ? 'WP' : autoChannel === 'email' ? 'Mail' : 'Gönder'}
                            </span>
                          </button>

                          {firm.quoteStatus === 'ONAYDA' && (
                            <button
                              onClick={() => handleApproveQuote(firm.id)}
                              disabled={isBusyRow || Boolean(bulkProgress)}
                              className="bg-green-600 hover:bg-green-500 disabled:opacity-40 text-white p-1.5 rounded-lg transition-colors inline-flex justify-center items-center"
                              title="Teklifi Onayla (Güncel tutarları firma kartına kalıcı işle)"
                            >
                              {isApprovingId === firm.id ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle size={14} />}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {filteredFirms.length > QUOTE_PAGE_SIZE && (
          <div className="flex items-center justify-between px-4 py-3 bg-slate-900/80 border-t border-slate-700 text-xs">
            <span className="text-slate-400">
              Toplam <b>{filteredFirms.length}</b> firma • Sayfa <b>{safeQuotePage}</b> / {totalQuotePages}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setQuotePage(p => Math.max(1, p - 1))}
                disabled={safeQuotePage <= 1}
                className="px-3 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 disabled:opacity-40"
              >
                Önceki
              </button>
              <button
                type="button"
                onClick={() => setQuotePage(p => Math.min(totalQuotePages, p + 1))}
                disabled={safeQuotePage >= totalQuotePages}
                className="px-3 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 disabled:opacity-40"
              >
                Sonraki
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ŞABLON DÜZENLEYİCİ */}
      {isEditorOpen && (
        <div className="fixed inset-0 bg-slate-900/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-slate-800 rounded-xl shadow-2xl border border-slate-700 w-full max-w-4xl max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between p-4 border-b border-slate-700 bg-slate-800/80 rounded-t-xl">
              <h2 className="text-lg font-bold text-slate-100 flex items-center gap-2">
                <Settings className="w-5 h-5 text-purple-400" />
                Şablon Düzenleyici
              </h2>
              <button onClick={() => setIsEditorOpen(false)} className="text-slate-400 hover:text-white transition-colors">
                <X size={24} />
              </button>
            </div>

            <div className="p-6 overflow-y-auto custom-scrollbar flex-1 space-y-6">
              <div className="bg-blue-900/20 text-blue-300 p-4 rounded-lg border border-blue-900/50 text-sm">
                <strong>Kullanabileceğiniz Değişkenler:</strong> PDF oluşturulurken bu metinler otomatik olarak değiştirilir.
                <ul className="list-disc ml-5 mt-2 space-y-1">
                  <li><code>{`{{FIRMA_ADI}}`}</code> : Tablodaki firmanın adı</li>
                  <li><code>{`{{YIL}}`}</code> : Seçilen Teklif Yılı (Örn: 2027)</li>
                  <li><code>{`{{ESKI_YIL}}`}</code> : Seçilen Teklif Yılı - 1 (Örn: 2026)</li>
                </ul>
              </div>

              <div className="space-y-2">
                <label className="text-sm font-medium text-slate-300 block">Üst Metin (Tablodan Önceki Kısım)</label>
                <div className="bg-white text-black rounded-lg overflow-hidden border border-slate-600">
                  <ReactQuill theme="snow" value={introText} onChange={setIntroText} modules={modules} className="h-48" />
                </div>
                <div className="h-10"></div>
              </div>

              <div className="space-y-2">
                <label className="text-sm font-medium text-slate-300 block">Alt Metin (Tablodan Sonraki Kısım)</label>
                <div className="bg-white text-black rounded-lg overflow-hidden border border-slate-600">
                  <ReactQuill theme="snow" value={footerText} onChange={setFooterText} modules={modules} className="h-48" />
                </div>
                <div className="h-10"></div>
              </div>
            </div>

            <div className="p-4 border-t border-slate-700 bg-slate-800/80 rounded-b-xl flex justify-end gap-3">
              <button
                onClick={() => setIsEditorOpen(false)}
                className="px-4 py-2 rounded-lg text-sm font-medium text-slate-300 hover:text-white bg-slate-700 hover:bg-slate-600 transition-colors"
              >
                İptal
              </button>
              <button
                onClick={handleSaveTemplates}
                className="px-4 py-2 rounded-lg text-sm font-medium text-white bg-purple-600 hover:bg-purple-500 transition-colors flex items-center gap-2 shadow-lg shadow-purple-900/20"
              >
                <Save size={16} /> Şablonu Kaydet
              </button>
            </div>
          </div>
        </div>
      )}

      {/* İLETİŞİM BİLGİSİ EKSİKSE HIZLI GÖNDERİM MODALI */}
      {sendModalFirm && (
        <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-slate-900 rounded-2xl shadow-2xl border border-slate-700 w-full max-w-xl flex flex-col overflow-hidden">
            <div className="flex items-center justify-between p-4 border-b border-slate-800 bg-slate-950/70">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <Send size={18} className="text-emerald-400" />
                  <span>İletişim Bilgisi Gir ve Gönder</span>
                </h3>
                <p className="text-xs text-slate-400 mt-0.5 truncate max-w-md">{sendModalFirm.name}</p>
              </div>
              <button
                onClick={() => !isSendingQuote && setSendModalFirm(null)}
                className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800"
              >
                <X size={20} />
              </button>
            </div>

            <div className="p-4 space-y-4 overflow-y-auto max-h-[75vh]">
              <div>
                <label className="text-xs font-semibold text-slate-400 block mb-1.5">Gönderim Kanalı</label>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setSendChannel('whatsapp')}
                    className={`py-2 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 border transition-all ${
                      sendChannel === 'whatsapp'
                        ? 'bg-emerald-600/20 border-emerald-500 text-emerald-300'
                        : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    <MessageSquare size={15} />
                    <span>WhatsApp</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSendChannel('email')}
                    className={`py-2 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 border transition-all ${
                      sendChannel === 'email'
                        ? 'bg-sky-600/20 border-sky-500 text-sky-300'
                        : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    <Mail size={15} />
                    <span>E-Posta</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSendChannel('both')}
                    className={`py-2 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 border transition-all ${
                      sendChannel === 'both'
                        ? 'bg-purple-600/20 border-purple-500 text-purple-300'
                        : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    <Send size={15} />
                    <span>Her İkisi</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {(sendChannel === 'whatsapp' || sendChannel === 'both') && (
                  <div className={sendChannel === 'whatsapp' ? 'sm:col-span-2' : ''}>
                    <label className="text-xs font-semibold text-slate-400 block mb-1">WhatsApp Telefon Numarası</label>
                    <input
                      type="tel"
                      value={sendPhone}
                      onChange={e => setSendPhone(e.target.value)}
                      placeholder="05XX XXX XX XX"
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white font-mono focus:border-emerald-500 outline-none"
                    />
                  </div>
                )}
                {(sendChannel === 'email' || sendChannel === 'both') && (
                  <div className={sendChannel === 'email' ? 'sm:col-span-2' : ''}>
                    <label className="text-xs font-semibold text-slate-400 block mb-1">E-Posta Adresi</label>
                    <input
                      type="email"
                      value={sendEmail}
                      onChange={e => setSendEmail(e.target.value)}
                      placeholder="yetkili@firma.com"
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:border-sky-500 outline-none"
                    />
                  </div>
                )}
              </div>

              {(sendChannel === 'email' || sendChannel === 'both') && (
                <div>
                  <label className="text-xs font-semibold text-slate-400 block mb-1">E-Posta Konusu</label>
                  <input
                    type="text"
                    value={sendSubject}
                    onChange={e => setSendSubject(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:border-sky-500 outline-none"
                  />
                </div>
              )}

              <div>
                <label className="text-xs font-semibold text-slate-400 block mb-1">Mesaj Metni (PDF otomatik eklenir)</label>
                <textarea
                  rows={5}
                  value={sendMessage}
                  onChange={e => setSendMessage(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:border-blue-500 outline-none resize-y"
                />
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={saveContactToFirm}
                  onChange={e => setSaveContactToFirm(e.target.checked)}
                  className="rounded border-slate-600 bg-slate-900 text-emerald-500 focus:ring-0"
                />
                <span>Girilen telefon / e-posta bilgisini firma kartına da kaydet</span>
              </label>

              {sendFeedback && (
                <div
                  className={`p-3 rounded-xl text-xs font-medium border ${
                    sendFeedback.type === 'success'
                      ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-300'
                      : 'bg-rose-500/10 border-rose-500/40 text-rose-300'
                  }`}
                >
                  {sendFeedback.text}
                </div>
              )}
            </div>

            <div className="p-4 border-t border-slate-800 bg-slate-950/70 flex justify-end gap-2">
              <button
                type="button"
                disabled={isSendingQuote}
                onClick={() => setSendModalFirm(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 transition-colors"
              >
                Vazgeç
              </button>
              <button
                type="button"
                disabled={isSendingQuote}
                onClick={handleConfirmSendQuote}
                className="px-5 py-2 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-500 transition-colors flex items-center gap-2 shadow-lg disabled:opacity-50"
              >
                {isSendingQuote ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
                <span>{isSendingQuote ? 'PDF Hazırlanıp Gönderiliyor...' : 'PDF ile Gönder'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <WaAntiBanModal
        open={showAntiBanModal}
        onClose={() => setShowAntiBanModal(false)}
        onSaved={(st) => {
          setAntiBanStatus(st);
          showToast('success', 'WhatsApp Anti-Ban koruma ayarları kaydedildi.');
        }}
      />
    </div>
  );
};

export default Quotes;
